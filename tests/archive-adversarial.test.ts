import { resolve } from "node:path";
import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import {
  OCSKIN_MAX_ENTRY_COUNT,
  OCSKIN_MAX_METADATA_BYTES,
  loadThemeDirectory,
  packTheme,
  unpackTheme,
} from "@open-chatgpt-skin/theme-core";

const MB = 1024 * 1024;
const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function replaceArchiveName(
  archive: Uint8Array,
  from: string,
  to: string,
): Uint8Array {
  const source = strToU8(from);
  const target = strToU8(to);
  if (source.length !== target.length) throw new Error("ZIP test names must have equal length");
  const output = archive.slice();
  let replacements = 0;
  for (let offset = 0; offset <= output.length - source.length; offset += 1) {
    if (source.every((value, index) => output[offset + index] === value)) {
      output.set(target, offset);
      replacements += 1;
      offset += source.length - 1;
    }
  }
  if (replacements < 2) throw new Error("ZIP test did not find local and central names");
  return output;
}

function addCentralDirectoryOnlyEntry(
  archive: Uint8Array,
  from: string,
  to: string,
): Uint8Array {
  const sourceName = strToU8(from);
  const targetName = strToU8(to);
  if (sourceName.length !== targetName.length) throw new Error("ZIP test names must have equal length");
  const eocdOffset = archive.length - 22;
  const eocd = new DataView(archive.buffer, archive.byteOffset + eocdOffset, 22);
  const centralOffset = eocd.getUint32(16, true);
  const centralBytes = eocd.getUint32(12, true);
  const entryCount = eocd.getUint16(10, true);
  let cursor = centralOffset;
  let cloned: Uint8Array | undefined;
  while (cursor < centralOffset + centralBytes) {
    const view = new DataView(archive.buffer, archive.byteOffset + cursor);
    const nameBytes = view.getUint16(28, true);
    const extraBytes = view.getUint16(30, true);
    const commentBytes = view.getUint16(32, true);
    const entryBytes = 46 + nameBytes + extraBytes + commentBytes;
    const name = archive.subarray(cursor + 46, cursor + 46 + nameBytes);
    if (name.length === sourceName.length && sourceName.every((value, index) => name[index] === value)) {
      cloned = archive.slice(cursor, cursor + entryBytes);
      cloned.set(targetName, 46);
      break;
    }
    cursor += entryBytes;
  }
  if (!cloned) throw new Error("ZIP test source central entry was not found");
  const output = new Uint8Array(archive.length + cloned.length);
  output.set(archive.subarray(0, eocdOffset), 0);
  output.set(cloned, eocdOffset);
  output.set(archive.subarray(eocdOffset), eocdOffset + cloned.length);
  const outputEocd = new DataView(output.buffer, eocdOffset + cloned.length, 22);
  outputEocd.setUint16(8, entryCount + 1, true);
  outputEocd.setUint16(10, entryCount + 1, true);
  outputEocd.setUint32(12, centralBytes + cloned.length, true);
  return output;
}

describe("ocskin adversarial archive boundaries", () => {
  it("derives a bounded entry budget from the supported theme structure", () => {
    // 25 useful media paths + theme/manifest/preview = 28; 64 retains more
    // than 2x headroom without accepting an unbounded tiny-entry flood.
    expect(OCSKIN_MAX_ENTRY_COUNT).toBe(64);
  });

  it("rejects floods of zero-byte or tiny entries before decompression", async () => {
    const zeroByteFlood = Object.fromEntries(Array.from(
      { length: OCSKIN_MAX_ENTRY_COUNT + 1 },
      (_, index) => [`assets/zero-${index}.png`, new Uint8Array()],
    ));
    await expect(unpackTheme(zipSync(zeroByteFlood)))
      .rejects.toMatchObject({ code: "ARCHIVE_ENTRY_COUNT_EXCEEDED" });

    const tinyFileFlood = Object.fromEntries(Array.from(
      { length: OCSKIN_MAX_ENTRY_COUNT + 1 },
      (_, index) => [`assets/tiny-${index}.png`, Uint8Array.of(index & 0xff)],
    ));
    await expect(unpackTheme(zipSync(tinyFileFlood)))
      .rejects.toMatchObject({ code: "ARCHIVE_ENTRY_COUNT_EXCEEDED" });
  });

  it("rejects empty files and explicit directory entries", async () => {
    await expect(unpackTheme(zipSync({
      "theme.json": new Uint8Array(),
      "manifest.json": strToU8("{}"),
    }))).rejects.toMatchObject({ code: "ARCHIVE_ENTRY_SIZE_INVALID" });

    await expect(unpackTheme(zipSync({
      "assets/": Uint8Array.of(1),
      "theme.json": strToU8("{}"),
    }))).rejects.toMatchObject({ code: "ARCHIVE_DIRECTORY_ENTRY" });
  });

  it("rejects exact and case-folded duplicate names", async () => {
    const exactDuplicate = replaceArchiveName(zipSync({
      "assets/a.png": png,
      "assets/b.png": png,
    }), "assets/b.png", "assets/a.png");
    await expect(unpackTheme(exactDuplicate))
      .rejects.toMatchObject({ code: "ARCHIVE_ENTRY_DUPLICATE" });

    await expect(unpackTheme(zipSync({
      "assets/Avatar.png": png,
      "assets/avatar.png": png,
    }))).rejects.toMatchObject({ code: "ARCHIVE_ENTRY_DUPLICATE" });
  });

  it("rejects central-directory entries that have no matching local file", async () => {
    const valid = packTheme(await loadThemeDirectory(
      resolve("themes/builtin/jinmo-midnight"),
    ));
    const forged = addCentralDirectoryOnlyEntry(
      valid,
      "assets/background.webp",
      "assets/backgroune.webp",
    );
    await expect(unpackTheme(forged))
      .rejects.toMatchObject({ code: "ARCHIVE_STRUCTURE_INVALID" });
  });

  it("rejects directory traversal, absolute, reserved, and unknown paths", async () => {
    for (const [name, code] of [
      ["../escape.png", "ARCHIVE_ENTRY_UNSAFE"],
      ["/absolute.png", "ARCHIVE_ENTRY_UNSAFE"],
      ["C:/absolute.png", "ARCHIVE_ENTRY_UNSAFE"],
      ["assets/CON.png", "ARCHIVE_ENTRY_UNSUPPORTED"],
      ["unknown.bin", "ARCHIVE_ENTRY_UNSUPPORTED"],
    ] as const) {
      await expect(unpackTheme(zipSync({ [name]: Uint8Array.of(1) })))
        .rejects.toMatchObject({ code });
    }
  });

  it("rejects symbolic links from Unix ZIP metadata", async () => {
    await expect(unpackTheme(zipSync({
      "assets/link.png": [png, {
        os: 3,
        attrs: (0o120777 << 16) >>> 0,
      }],
    }))).rejects.toMatchObject({ code: "ARCHIVE_ENTRY_SYMLINK" });
  });

  it("rejects oversized individual media and metadata entries", async () => {
    await expect(unpackTheme(zipSync({
      "assets/oversized.png": new Uint8Array(16 * MB + 1),
    }, { level: 9 }))).rejects.toMatchObject({ code: "ARCHIVE_ENTRY_TOO_LARGE" });

    await expect(unpackTheme(zipSync({
      "theme.json": new Uint8Array(OCSKIN_MAX_METADATA_BYTES + 1).fill(0x20),
      "manifest.json": strToU8("{}"),
    }, { level: 9 }))).rejects.toMatchObject({ code: "ARCHIVE_ENTRY_TOO_LARGE" });
  });

  it("rejects both undeclared actual files and declared missing files", async () => {
    const theme = strToU8(JSON.stringify({
      schemaVersion: 3,
      kind: "theme",
      id: "drift-test",
      name: "Drift",
      version: "1.0.0",
      author: "test",
    }));
    const emptyManifest = strToU8(JSON.stringify({
      schemaVersion: 1,
      themeId: "drift-test",
      themeVersion: "1.0.0",
      files: {},
    }));
    await expect(unpackTheme(zipSync({
      "theme.json": theme,
      "manifest.json": emptyManifest,
      "assets/extra.png": png,
    }))).rejects.toMatchObject({ code: "ARCHIVE_MANIFEST_MISMATCH" });

    const missingManifest = strToU8(JSON.stringify({
      schemaVersion: 1,
      themeId: "drift-test",
      themeVersion: "1.0.0",
      files: {
        "theme.json": { bytes: theme.length, sha256: "0".repeat(64) },
        "assets/missing.png": { bytes: png.length, sha256: "0".repeat(64) },
      },
    }));
    await expect(unpackTheme(zipSync({
      "theme.json": theme,
      "manifest.json": missingManifest,
    }))).rejects.toMatchObject({ code: "ARCHIVE_MANIFEST_MISMATCH" });
  });
});
