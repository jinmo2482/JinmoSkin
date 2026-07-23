import { createHash } from "node:crypto";
import {
  AsyncUnzipInflate,
  strFromU8,
  strToU8,
  Unzip,
  zipSync,
} from "fflate";
import { z } from "zod";
import {
  isSafeThemePath,
  ThemeIdSchema,
  ThemeVersionSchema,
} from "@open-chatgpt-skin/theme-schema";
import {
  THEME_MAX_FONT_BYTES,
  THEME_MAX_IMAGE_BYTES,
  THEME_MAX_PREVIEW_BYTES,
  validateThemeBundle,
} from "./assets.js";
import { ThemeValidationError } from "./errors.js";
import type { ValidatedThemeBundle } from "./types.js";

export const OCSKIN_MAX_ARCHIVE_BYTES = 32 * 1024 * 1024;
export const OCSKIN_MAX_EXPANDED_BYTES = 32 * 1024 * 1024;
export const OCSKIN_MAX_METADATA_BYTES = 256 * 1024;

// A maximally useful v3 theme has 25 distinct media files: background,
// portrait, profile avatar, four suggestion images, sixteen decoration
// images, and two fonts. Adding theme.json, manifest.json, and preview.webp
// yields 28 entries. The limit of 64 is more than twice that structure so it
// leaves room for compatible schema growth without allowing tiny-entry floods.
export const OCSKIN_MAX_ENTRY_COUNT = 64;

const ZIP_END_OF_CENTRAL_DIRECTORY = 0x06054b50;
const ZIP_CENTRAL_DIRECTORY_ENTRY = 0x02014b50;
const ZIP_EOCD_MIN_BYTES = 22;
const ZIP_MAX_COMMENT_BYTES = 0xffff;
const ZIP_CENTRAL_ENTRY_FIXED_BYTES = 46;

interface ZipEntryMetadata {
  readonly name: string;
  readonly compressedBytes: number;
  readonly expandedBytes: number;
}

export interface OcskinManifest {
  readonly schemaVersion: 1;
  readonly themeId: string;
  readonly themeVersion: string;
  readonly files: Readonly<Record<string, {
    readonly bytes: number;
    readonly sha256: string;
  }>>;
}

const ManifestSchema = z.object({
  schemaVersion: z.literal(1),
  themeId: ThemeIdSchema,
  themeVersion: ThemeVersionSchema,
  files: z.record(z.object({
    bytes: z.number().int().min(1).max(OCSKIN_MAX_EXPANDED_BYTES),
    sha256: z.string().regex(/^[0-9a-f]{64}$/),
  }).strict()),
}).strict();

function sha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function safeArchiveName(name: string): boolean {
  return Boolean(name) &&
    name === name.normalize("NFC") &&
    !name.startsWith("/") &&
    !name.includes("\\") &&
    !/^[a-z]:/i.test(name) &&
    name.split("/").every((part) => part && part !== "." && part !== "..");
}

export function createOcskinFiles(
  bundle: ValidatedThemeBundle,
): ReadonlyMap<string, Uint8Array> {
  const validated = validateThemeBundle(bundle.theme, bundle.files);
  const themeBytes = strToU8(`${JSON.stringify(validated.theme, null, 2)}\n`);
  const content = new Map<string, Uint8Array>([["theme.json", themeBytes]]);
  for (const [name, bytes] of [...validated.files.entries()]
    .sort(([left], [right]) => left.localeCompare(right))) {
    content.set(name, bytes);
  }

  const manifest: OcskinManifest = {
    schemaVersion: 1,
    themeId: validated.theme.id,
    themeVersion: validated.theme.version,
    files: Object.fromEntries([...content].map(([name, bytes]) => [
      name,
      { bytes: bytes.length, sha256: sha256(bytes) },
    ])),
  };
  const packageFiles = new Map(content);
  packageFiles.set(
    "manifest.json",
    strToU8(`${JSON.stringify(manifest, null, 2)}\n`),
  );

  if (packageFiles.size > OCSKIN_MAX_ENTRY_COUNT) {
    throw new ThemeValidationError(
      "PACKAGE_ENTRY_COUNT_EXCEEDED",
      `theme package exceeds ${OCSKIN_MAX_ENTRY_COUNT} entries`,
    );
  }

  const expandedBytes = [...packageFiles.values()]
    .reduce((total, bytes) => total + bytes.length, 0);
  if (expandedBytes > OCSKIN_MAX_EXPANDED_BYTES) {
    throw new ThemeValidationError(
      "PACKAGE_EXPANDED_TOO_LARGE",
      "expanded archive exceeds 32 MB",
    );
  }
  return packageFiles;
}

export function packTheme(bundle: ValidatedThemeBundle): Uint8Array {
  const packed = zipSync(Object.fromEntries(createOcskinFiles(bundle)), {
    level: 9,
    // ZIP stores local calendar fields. Constructing the epoch in local time
    // keeps archive bytes identical across build dates and time zones.
    mtime: new Date(1980, 0, 1, 0, 0, 0, 0),
  });
  if (packed.length > OCSKIN_MAX_ARCHIVE_BYTES) {
    throw new ThemeValidationError("PACKAGE_TOO_LARGE", "archive exceeds 32 MB");
  }
  return packed;
}

function concat(chunks: readonly Uint8Array[], bytes: number): Uint8Array {
  const output = new Uint8Array(bytes);
  let offset = 0;
  for (const chunk of chunks) {
    output.set(chunk, offset);
    offset += chunk.length;
  }
  return output;
}

function findEndOfCentralDirectory(bytes: Uint8Array): number {
  const earliest = Math.max(
    0,
    bytes.length - ZIP_EOCD_MIN_BYTES - ZIP_MAX_COMMENT_BYTES,
  );
  for (let offset = bytes.length - ZIP_EOCD_MIN_BYTES; offset >= earliest; offset -= 1) {
    if (new DataView(bytes.buffer, bytes.byteOffset + offset, 4)
      .getUint32(0, true) === ZIP_END_OF_CENTRAL_DIRECTORY) {
      return offset;
    }
  }
  throw new ThemeValidationError(
    "ARCHIVE_STRUCTURE_INVALID",
    "ZIP end-of-central-directory record is missing",
  );
}

function maximumEntryBytes(name: string): number {
  if (name === "theme.json" || name === "manifest.json") {
    return OCSKIN_MAX_METADATA_BYTES;
  }
  if (name === "preview.webp") return THEME_MAX_PREVIEW_BYTES;
  if (name.toLowerCase().endsWith(".woff2")) return THEME_MAX_FONT_BYTES;
  return THEME_MAX_IMAGE_BYTES;
}

function validateArchiveEntryName(name: string): void {
  if (name.endsWith("/")) {
    throw new ThemeValidationError(
      "ARCHIVE_DIRECTORY_ENTRY",
      `directory entries are not supported: ${name}`,
    );
  }
  if (!safeArchiveName(name) || name.length > 240) {
    throw new ThemeValidationError(
      "ARCHIVE_ENTRY_UNSAFE",
      `unsafe archive entry: ${name}`,
    );
  }
  const metadataFile = name === "theme.json" ||
    name === "manifest.json" ||
    name === "preview.webp";
  if (!metadataFile && !isSafeThemePath(name)) {
    throw new ThemeValidationError(
      "ARCHIVE_ENTRY_UNSUPPORTED",
      `unsupported archive entry: ${name}`,
    );
  }
}

function inspectZipDirectory(bytes: Uint8Array): ReadonlyMap<string, ZipEntryMetadata> {
  const eocdOffset = findEndOfCentralDirectory(bytes);
  const eocd = new DataView(bytes.buffer, bytes.byteOffset + eocdOffset);
  const diskNumber = eocd.getUint16(4, true);
  const centralDisk = eocd.getUint16(6, true);
  const entriesOnDisk = eocd.getUint16(8, true);
  const entryCount = eocd.getUint16(10, true);
  const centralBytes = eocd.getUint32(12, true);
  const centralOffset = eocd.getUint32(16, true);
  const commentBytes = eocd.getUint16(20, true);
  if (eocdOffset + ZIP_EOCD_MIN_BYTES + commentBytes !== bytes.length ||
    diskNumber !== 0 || centralDisk !== 0 || entriesOnDisk !== entryCount ||
    entryCount === 0xffff || centralBytes === 0xffffffff || centralOffset === 0xffffffff ||
    centralOffset + centralBytes !== eocdOffset) {
    throw new ThemeValidationError(
      "ARCHIVE_STRUCTURE_INVALID",
      "ZIP central-directory structure is unsupported",
    );
  }
  if (entryCount > OCSKIN_MAX_ENTRY_COUNT) {
    throw new ThemeValidationError(
      "ARCHIVE_ENTRY_COUNT_EXCEEDED",
      `archive exceeds ${OCSKIN_MAX_ENTRY_COUNT} entries`,
    );
  }

  const entries = new Map<string, ZipEntryMetadata>();
  const caseFoldedNames = new Set<string>();
  let expandedTotal = 0;
  let cursor = centralOffset;
  for (let index = 0; index < entryCount; index += 1) {
    if (cursor + ZIP_CENTRAL_ENTRY_FIXED_BYTES > eocdOffset) {
      throw new ThemeValidationError(
        "ARCHIVE_STRUCTURE_INVALID",
        "ZIP central-directory entry is truncated",
      );
    }
    const view = new DataView(bytes.buffer, bytes.byteOffset + cursor);
    if (view.getUint32(0, true) !== ZIP_CENTRAL_DIRECTORY_ENTRY) {
      throw new ThemeValidationError(
        "ARCHIVE_STRUCTURE_INVALID",
        "ZIP central-directory entry is invalid",
      );
    }
    const madeBy = view.getUint16(4, true);
    const flags = view.getUint16(8, true);
    const compression = view.getUint16(10, true);
    const compressedBytes = view.getUint32(20, true);
    const expandedBytes = view.getUint32(24, true);
    const nameBytes = view.getUint16(28, true);
    const extraBytes = view.getUint16(30, true);
    const entryCommentBytes = view.getUint16(32, true);
    const diskStart = view.getUint16(34, true);
    const externalAttributes = view.getUint32(38, true);
    const entryBytes = ZIP_CENTRAL_ENTRY_FIXED_BYTES + nameBytes +
      extraBytes + entryCommentBytes;
    if (nameBytes === 0 || cursor + entryBytes > eocdOffset || diskStart !== 0 ||
      compressedBytes === 0xffffffff || expandedBytes === 0xffffffff) {
      throw new ThemeValidationError(
        "ARCHIVE_STRUCTURE_INVALID",
        "ZIP central-directory metadata is invalid",
      );
    }
    const name = strFromU8(bytes.subarray(
      cursor + ZIP_CENTRAL_ENTRY_FIXED_BYTES,
      cursor + ZIP_CENTRAL_ENTRY_FIXED_BYTES + nameBytes,
    ));
    const hostSystem = madeBy >>> 8;
    const unixMode = externalAttributes >>> 16;
    const unixFileType = unixMode & 0o170000;
    if (unixFileType === 0o120000) {
      throw new ThemeValidationError(
        "ARCHIVE_ENTRY_SYMLINK",
        `symbolic links are not supported: ${name}`,
      );
    }
    if (name.endsWith("/") || unixFileType === 0o040000 ||
      (externalAttributes & 0x10) !== 0) {
      throw new ThemeValidationError(
        "ARCHIVE_DIRECTORY_ENTRY",
        `directory entries are not supported: ${name}`,
      );
    }
    if (hostSystem === 3 && unixFileType !== 0 && unixFileType !== 0o100000) {
      throw new ThemeValidationError(
        "ARCHIVE_ENTRY_UNSUPPORTED",
        `unsupported Unix file type: ${name}`,
      );
    }
    if ((flags & 0x1) !== 0 || (compression !== 0 && compression !== 8)) {
      throw new ThemeValidationError(
        "ARCHIVE_COMPRESSION_UNSUPPORTED",
        `unsupported ZIP encoding for entry: ${name}`,
      );
    }
    validateArchiveEntryName(name);
    const caseFoldedName = name.normalize("NFC").toLowerCase();
    if (entries.has(name) || caseFoldedNames.has(caseFoldedName)) {
      throw new ThemeValidationError(
        "ARCHIVE_ENTRY_DUPLICATE",
        `duplicate archive entry: ${name}`,
      );
    }
    if (expandedBytes < 1 || !Number.isSafeInteger(expandedBytes)) {
      throw new ThemeValidationError(
        "ARCHIVE_ENTRY_SIZE_INVALID",
        `invalid archive entry size: ${name}`,
      );
    }
    if (expandedBytes > maximumEntryBytes(name)) {
      throw new ThemeValidationError(
        "ARCHIVE_ENTRY_TOO_LARGE",
        `archive entry exceeds its size limit: ${name}`,
      );
    }
    expandedTotal += expandedBytes;
    if (expandedTotal > OCSKIN_MAX_EXPANDED_BYTES) {
      throw new ThemeValidationError(
        "PACKAGE_EXPANDED_TOO_LARGE",
        "expanded archive exceeds 32 MB",
      );
    }
    entries.set(name, { name, compressedBytes, expandedBytes });
    caseFoldedNames.add(caseFoldedName);
    cursor += entryBytes;
  }
  if (cursor !== centralOffset + centralBytes) {
    throw new ThemeValidationError(
      "ARCHIVE_STRUCTURE_INVALID",
      "ZIP central-directory size does not match its entries",
    );
  }
  return entries;
}

async function readZipEntries(bytes: Uint8Array): Promise<Map<string, Uint8Array>> {
  if (bytes.length > OCSKIN_MAX_ARCHIVE_BYTES) {
    throw new ThemeValidationError("PACKAGE_TOO_LARGE", "archive exceeds 32 MB");
  }
  const expectedEntries = inspectZipDirectory(bytes);

  return new Promise((resolve, reject) => {
    const entries = new Map<string, Uint8Array>();
    const seen = new Set<string>();
    const seenCaseFolded = new Set<string>();
    let pending = 0;
    let inputComplete = false;
    let expandedBytes = 0;
    let settled = false;
    const terminators = new Set<() => void>();

    const fail = (error: unknown): void => {
      if (settled) return;
      settled = true;
      for (const terminate of terminators) terminate();
      terminators.clear();
      reject(error);
    };
    const complete = (): void => {
      if (!settled && inputComplete && pending === 0) {
        if (seen.size !== expectedEntries.size ||
          [...expectedEntries.keys()].some((name) => !seen.has(name))) {
          fail(new ThemeValidationError(
            "ARCHIVE_STRUCTURE_INVALID",
            "ZIP central directory contains an entry without matching local data",
          ));
          return;
        }
        settled = true;
        resolve(entries);
      }
    };

    const unzip = new Unzip((file) => {
      try {
        const name = file.name;
        validateArchiveEntryName(name);
        const expected = expectedEntries.get(name);
        if (!expected) {
          throw new ThemeValidationError(
            "ARCHIVE_STRUCTURE_INVALID",
            `local ZIP entry is absent from the central directory: ${name}`,
          );
        }

        const caseFoldedName = name.normalize("NFC").toLowerCase();
        if (seen.has(name) || seenCaseFolded.has(caseFoldedName)) {
          throw new ThemeValidationError(
            "ARCHIVE_ENTRY_DUPLICATE",
            `duplicate archive entry: ${name}`,
          );
        }
        seen.add(name);
        seenCaseFolded.add(caseFoldedName);

        const originalSize = file.originalSize;
        const compressedSize = file.size;
        if (typeof originalSize !== "number" ||
          !Number.isSafeInteger(originalSize) ||
          originalSize < 1 || originalSize !== expected.expandedBytes ||
          (compressedSize !== undefined && compressedSize !== expected.compressedBytes)) {
          throw new ThemeValidationError(
            "ARCHIVE_ENTRY_SIZE_INVALID",
            `invalid archive entry size: ${name}`,
          );
        }
        expandedBytes += originalSize;
        if (expandedBytes > OCSKIN_MAX_EXPANDED_BYTES) {
          throw new ThemeValidationError(
            "PACKAGE_EXPANDED_TOO_LARGE",
            "expanded archive exceeds 32 MB",
          );
        }

        pending += 1;
        const chunks: Uint8Array[] = [];
        let received = 0;
        const terminate = () => file.terminate();
        terminators.add(terminate);
        file.ondata = (error, chunk, final) => {
          if (error) {
            fail(error);
            return;
          }
          received += chunk.length;
          if (received > originalSize || received > OCSKIN_MAX_EXPANDED_BYTES) {
            fail(new ThemeValidationError("ARCHIVE_ENTRY_TOO_LARGE", name));
            return;
          }
          chunks.push(chunk);
          if (final) {
            terminators.delete(terminate);
            entries.set(name, concat(chunks, received));
            pending -= 1;
            complete();
          }
        };
        file.start();
      } catch (error) {
        fail(error);
      }
    });

    unzip.register(AsyncUnzipInflate);
    try {
      unzip.push(bytes, true);
      inputComplete = true;
      complete();
    } catch (error) {
      fail(error);
    }
  });
}

export async function unpackTheme(bytes: Uint8Array): Promise<ValidatedThemeBundle> {
  const entries = await readZipEntries(bytes);
  const themeBytes = entries.get("theme.json");
  const manifestBytes = entries.get("manifest.json");
  if (!themeBytes || !manifestBytes) {
    throw new ThemeValidationError(
      "ARCHIVE_REQUIRED_FILE_MISSING",
      "theme.json and manifest.json are required",
    );
  }

  let manifest: OcskinManifest;
  try {
    manifest = ManifestSchema.parse(
      JSON.parse(strFromU8(manifestBytes)),
    ) as OcskinManifest;
  } catch (error) {
    throw new ThemeValidationError(
      "ARCHIVE_MANIFEST_INVALID",
      error instanceof Error ? error.message : String(error),
    );
  }

  const actualNames = [...entries.keys()]
    .filter((name) => name !== "manifest.json")
    .sort();
  const expectedNames = Object.keys(manifest.files).sort();
  if (JSON.stringify(actualNames) !== JSON.stringify(expectedNames)) {
    throw new ThemeValidationError(
      "ARCHIVE_MANIFEST_MISMATCH",
      "archive entries do not match manifest",
    );
  }

  for (const [name, expected] of Object.entries(manifest.files)) {
    const file = entries.get(name);
    if (!file || file.length !== expected.bytes || sha256(file) !== expected.sha256) {
      throw new ThemeValidationError(
        "ARCHIVE_HASH_MISMATCH",
        `archive file failed verification: ${name}`,
      );
    }
  }

  let themeValue: unknown;
  try {
    themeValue = JSON.parse(strFromU8(themeBytes));
  } catch (error) {
    throw new ThemeValidationError(
      "ARCHIVE_THEME_JSON_INVALID",
      error instanceof Error ? error.message : String(error),
    );
  }
  const files = new Map([...entries].filter(([name]) =>
    name.startsWith("assets/") ||
    name.startsWith("fonts/") ||
    name === "preview.webp"
  ));
  const bundle = validateThemeBundle(themeValue, files);
  if (bundle.theme.id !== manifest.themeId ||
    bundle.theme.version !== manifest.themeVersion) {
    throw new ThemeValidationError(
      "ARCHIVE_IDENTITY_MISMATCH",
      "theme identity does not match manifest",
    );
  }
  return bundle;
}
