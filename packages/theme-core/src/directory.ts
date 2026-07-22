import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import {
  parseThemeDocument,
  themeAssetPaths,
  type ThemeDocument,
} from "@open-chatgpt-skin/theme-schema";
import {
  THEME_MAX_FONT_BYTES,
  THEME_MAX_IMAGE_BYTES,
  THEME_MAX_PREVIEW_BYTES,
  validateThemeBundle,
} from "./assets.js";
import { ThemeValidationError } from "./errors.js";
import type { ValidatedThemeBundle } from "./types.js";

export class ThemeDirectoryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ThemeDirectoryError";
  }
}

async function readBoundedFile(
  path: string,
  limit: number,
  tooLargeCode: string,
): Promise<Uint8Array> {
  const info = await stat(path);
  if (!info.isFile()) {
    throw new ThemeDirectoryError(`Asset is not a file: ${path}`);
  }
  if (info.size > limit) {
    throw new ThemeValidationError(tooLargeCode, `${path} exceeds its size limit`);
  }
  return readFile(path);
}

async function readDeclaredAsset(
  directory: string,
  name: string,
): Promise<Uint8Array> {
  const isFont = name.toLowerCase().endsWith(".woff2");
  try {
    return await readBoundedFile(
      join(directory, ...name.split("/")),
      isFont ? THEME_MAX_FONT_BYTES : THEME_MAX_IMAGE_BYTES,
      isFont ? "FONT_TOO_LARGE" : "IMAGE_TOO_LARGE",
    );
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      throw new ThemeValidationError(
        "ASSET_MISSING",
        `missing declared asset: ${name}`,
      );
    }
    throw error;
  }
}

export async function loadThemeDirectory(directory: string): Promise<ValidatedThemeBundle> {
  const themeText = await readFile(join(directory, "theme.json"), "utf8");
  let theme: ThemeDocument;
  try {
    theme = parseThemeDocument(JSON.parse(themeText));
  } catch (error) {
    throw new ThemeValidationError(
      "THEME_SCHEMA_INVALID",
      error instanceof Error ? error.message : String(error),
    );
  }

  const files = new Map<string, Uint8Array>();
  // themeAssetPaths is the schema-owned, de-duplicated inventory for every
  // local resource slot, including v3 profile and suggestion imagery.
  for (const name of themeAssetPaths(theme)) {
    files.set(name, await readDeclaredAsset(directory, name));
  }

  try {
    files.set("preview.webp", await readBoundedFile(
      join(directory, "preview.webp"),
      THEME_MAX_PREVIEW_BYTES,
      "PREVIEW_TOO_LARGE",
    ));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }

  return validateThemeBundle(theme, files);
}
