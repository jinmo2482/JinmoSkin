import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import sharp from "sharp";
import { z } from "zod";
import {
  createOcskinFiles,
  type ValidatedThemeBundle,
} from "@open-chatgpt-skin/theme-core";
import type { ValidationSummary } from "./contracts.js";
import { MarketError } from "./errors.js";

const MARKET_MAX_IMAGE_PIXELS = 25_000_000;
const MARKET_MAX_VERSION_BYTES = 64;
const NON_DISTRIBUTABLE = new Set([
  "blocked",
  "upstream-fixture",
  "development-demo",
]);

sharp.concurrency(1);
sharp.cache({ files: 0, items: 16, memory: 16 });

const CommercialAssetsSubsetSchema = z.object({
  files: z.array(z.object({
    classification: z.string(),
    sha256: z.string().regex(/^[0-9a-f]{64}$/),
  }).passthrough()),
}).passthrough();

export interface MarketPolicyOptions {
  readonly forbiddenAssetHashes?: ReadonlySet<string>;
}

export interface MarketValidationResult {
  readonly preview: Uint8Array;
  readonly previewSha256: string;
  readonly normalizedManifestJson: string;
  readonly themeJson: string;
  readonly summary: ValidationSummary;
}

function sha256(bytes: Uint8Array | string): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function isHttpsUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password;
  } catch {
    return false;
  }
}

async function fullyDecodeImage(name: string, bytes: Uint8Array): Promise<void> {
  try {
    const metadata = await sharp(bytes, {
      animated: false,
      failOn: "error",
      limitInputPixels: MARKET_MAX_IMAGE_PIXELS,
      sequentialRead: true,
    }).metadata();
    if (!metadata.width || !metadata.height ||
      metadata.width * metadata.height > MARKET_MAX_IMAGE_PIXELS ||
      (metadata.pages ?? 1) !== 1) {
      throw new Error("image dimensions or frame count exceed market policy");
    }
    await sharp(bytes, {
      animated: false,
      failOn: "error",
      limitInputPixels: MARKET_MAX_IMAGE_PIXELS,
      sequentialRead: true,
    }).raw().toBuffer();
  } catch {
    throw new MarketError(
      "MARKET_MEDIA_INVALID",
      `theme media failed complete decode: ${name}`,
      422,
      "MARKET_MEDIA_INVALID",
    );
  }
}

export async function loadForbiddenAssetHashes(configPath: string): Promise<ReadonlySet<string>> {
  const parsed = CommercialAssetsSubsetSchema.parse(
    JSON.parse(await readFile(configPath, "utf8")),
  );
  return new Set(parsed.files
    .filter((file) => NON_DISTRIBUTABLE.has(file.classification))
    .map((file) => file.sha256));
}

export async function validateMarketBundle(
  bundle: ValidatedThemeBundle,
  archiveSha256: string,
  archiveSize: number,
  options: MarketPolicyOptions = {},
): Promise<MarketValidationResult> {
  const theme = bundle.theme;
  if (theme.kind !== "theme" || theme.rights.localOnly) {
    throw new MarketError(
      "MARKET_THEME_NOT_PUBLIC",
      "market uploads must be non-local theme packages",
      422,
      "MARKET_THEME_NOT_PUBLIC",
    );
  }
  if (Buffer.byteLength(theme.version, "utf8") > MARKET_MAX_VERSION_BYTES) {
    throw new MarketError(
      "MARKET_VERSION_INVALID",
      "theme version is too long for market storage",
      422,
      "MARKET_VERSION_INVALID",
    );
  }
  if (!theme.rights.licenseId.trim() || !theme.rights.attribution?.trim()) {
    throw new MarketError(
      "MARKET_RIGHTS_DECLARATION_REQUIRED",
      "license and attribution declarations are required",
      422,
      "MARKET_RIGHTS_DECLARATION_REQUIRED",
    );
  }
  if (theme.rights.source && !isHttpsUrl(theme.rights.source)) {
    throw new MarketError(
      "MARKET_SOURCE_URL_INVALID",
      "rights source URL must use HTTPS",
      422,
      "MARKET_SOURCE_URL_INVALID",
    );
  }
  if (Object.keys(theme.assets.fonts ?? {}).length > 0) {
    throw new MarketError(
      "MARKET_FONT_UNSUPPORTED",
      "custom fonts are not accepted by the first market release",
      422,
      "MARKET_FONT_UNSUPPORTED",
    );
  }

  const preview = bundle.files.get("preview.webp");
  if (!preview) {
    throw new MarketError(
      "MARKET_PREVIEW_REQUIRED",
      "preview.webp is required for market uploads",
      422,
      "MARKET_PREVIEW_REQUIRED",
    );
  }

  const forbiddenHashes = options.forbiddenAssetHashes ?? new Set<string>();
  for (const bytes of createOcskinFiles(bundle).values()) {
    if (forbiddenHashes.has(sha256(bytes))) {
      throw new MarketError(
        "MARKET_ASSET_BLOCKED",
        "theme contains content excluded by the commercial distribution policy",
        422,
        "MARKET_ASSET_BLOCKED",
      );
    }
  }
  const normalizedFiles: Record<string, { bytes: number; sha256: string }> = {};
  for (const [name, bytes] of [...bundle.files].sort(([left], [right]) => left.localeCompare(right))) {
    const fileHash = sha256(bytes);
    if (!name.toLowerCase().endsWith(".woff2")) await fullyDecodeImage(name, bytes);
    normalizedFiles[name] = { bytes: bytes.byteLength, sha256: fileHash };
  }

  const themeJson = JSON.stringify(theme);
  normalizedFiles["theme.json"] = {
    bytes: Buffer.byteLength(themeJson, "utf8"),
    sha256: sha256(themeJson),
  };
  const previewSha256 = sha256(preview);
  const normalizedManifestJson = JSON.stringify({
    schemaVersion: 1,
    themeId: theme.id,
    themeVersion: theme.version,
    files: normalizedFiles,
  });
  const summary: ValidationSummary = {
    valid: true,
    themeId: theme.id,
    version: theme.version,
    archiveSha256,
    archiveSize,
    previewSha256,
    previewSize: preview.byteLength,
    checks: [
      { name: "archive", status: "passed", detail: "theme-core archive and manifest validation" },
      { name: "schema", status: "passed", detail: `Theme Schema v${theme.schemaVersion}` },
      { name: "preview", status: "passed", detail: "preview.webp present and fully decoded" },
      { name: "media", status: "passed", detail: "declared media signatures and complete decode" },
      { name: "resources", status: "passed", detail: "local declared resources only" },
      { name: "fonts", status: "passed", detail: "no custom fonts in first-release policy" },
      { name: "commercial-policy", status: "passed", detail: "no known excluded asset hash" },
      { name: "rights-declaration", status: "passed", detail: "license and attribution declared; review pending" },
    ],
  };
  return { preview, previewSha256, normalizedManifestJson, themeJson, summary };
}
