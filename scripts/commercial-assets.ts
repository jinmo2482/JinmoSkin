import { createHash } from "node:crypto";
import {
  lstat,
  readFile,
  readdir,
} from "node:fs/promises";
import {
  isAbsolute,
  join,
  relative,
  resolve,
  sep,
} from "node:path";

export const COMMERCIAL_ASSET_POLICY_PATH = "config/commercial-assets.json";
export const DESKTOP_COMMERCIAL_PROFILE = "desktop-commercial";
export const REQUIRED_COMMERCIAL_ROOT_NOTICES = [
  "LICENSE",
  "THIRD_PARTY_NOTICES.md",
] as const;
export const REQUIRED_COMMERCIAL_MONITORED_ROOTS = [
  "assets",
  "themes",
  "docs/assets",
] as const;
export const COMMERCIAL_DERIVED_PAYLOAD_FILES = [
  "themes/catalog.json",
] as const;

export const COMMERCIAL_ASSET_CLASSIFICATIONS = [
  "upstream-fixture",
  "development-demo",
  "jinmoskin-distributable",
  "blocked",
] as const;

export type CommercialAssetClassification =
  typeof COMMERCIAL_ASSET_CLASSIFICATIONS[number];

export const COMMERCIAL_MEDIA_TYPES = [
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/svg+xml",
  "font/woff2",
] as const;

export type CommercialMediaType = typeof COMMERCIAL_MEDIA_TYPES[number];

export type CommercialAssetErrorCode =
  | "COMMERCIAL_ASSET_POLICY_INVALID"
  | "COMMERCIAL_ASSET_PATH_INVALID"
  | "COMMERCIAL_ASSET_DUPLICATE"
  | "COMMERCIAL_ASSET_CASE_COLLISION"
  | "COMMERCIAL_ASSET_UNKNOWN"
  | "COMMERCIAL_ASSET_MISSING"
  | "COMMERCIAL_ASSET_SYMLINK"
  | "COMMERCIAL_ASSET_HASH_MISMATCH"
  | "COMMERCIAL_ASSET_TARGET_FORBIDDEN"
  | "COMMERCIAL_ASSET_PROFILE_INVALID"
  | "COMMERCIAL_ASSET_MEDIA_INVALID"
  | "COMMERCIAL_PAYLOAD_INVALID"
  | "COMMERCIAL_PAYLOAD_ASSET_FORBIDDEN"
  | "COMMERCIAL_PAYLOAD_ASSET_UNAPPROVED"
  | "COMMERCIAL_PAYLOAD_HASH_FORBIDDEN"
  | "COMMERCIAL_PAYLOAD_NOTICE_MISSING"
  | "COMMERCIAL_PAYLOAD_CATALOG_INVALID"
  | "COMMERCIAL_PAYLOAD_MANIFEST_INVALID";

export class CommercialAssetError extends Error {
  readonly code: CommercialAssetErrorCode;
  readonly assetPath: string | undefined;

  constructor(
    code: CommercialAssetErrorCode,
    message: string,
    assetPath?: string,
  ) {
    super(message);
    this.name = "CommercialAssetError";
    this.code = code;
    this.assetPath = assetPath;
  }
}

export interface CommercialAssetFile {
  readonly path: string;
  readonly classification: CommercialAssetClassification;
  readonly sha256: string;
  readonly mediaType: CommercialMediaType | null;
  readonly releaseTargets: readonly string[];
}

export interface CommercialTheme {
  readonly id: string;
  readonly path: string;
  readonly classification: CommercialAssetClassification;
  readonly releaseTargets: readonly string[];
}

export interface CommercialReleaseProfile {
  readonly assetPaths: readonly string[];
  readonly themeIds: readonly string[];
  readonly rootNotices: readonly string[];
}

export interface CommercialAssetPolicy {
  readonly schemaVersion: 1;
  readonly monitoredRoots: readonly string[];
  readonly files: readonly CommercialAssetFile[];
  readonly themes: readonly CommercialTheme[];
  readonly profiles: Readonly<Record<string, CommercialReleaseProfile>>;
}

export interface ResolvedCommercialTheme extends CommercialTheme {
  readonly catalogPath: string;
  readonly releaseFiles: readonly CommercialAssetFile[];
}

export interface ResolvedCommercialProfile {
  readonly id: string;
  readonly assetFiles: readonly CommercialAssetFile[];
  readonly themes: readonly ResolvedCommercialTheme[];
  readonly rootNoticeFiles: readonly CommercialAssetFile[];
  readonly releaseFiles: readonly CommercialAssetFile[];
  readonly derivedFiles: typeof COMMERCIAL_DERIVED_PAYLOAD_FILES;
}

export interface CommercialSourceVerification {
  readonly policy: CommercialAssetPolicy;
  readonly profile: ResolvedCommercialProfile;
  readonly filesVerified: number;
  readonly distributableFiles: number;
}

export interface CommercialPayloadVerification {
  readonly profile: string;
  readonly filesVerified: number;
  readonly assetsVerified: number;
  readonly themesVerified: number;
}

type JsonRecord = Record<string, unknown>;

function fail(
  code: CommercialAssetErrorCode,
  message: string,
  assetPath?: string,
): never {
  throw new CommercialAssetError(code, message, assetPath);
}

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function record(value: unknown, label: string): JsonRecord {
  if (!isRecord(value)) {
    fail("COMMERCIAL_ASSET_POLICY_INVALID", `${label} must be an object`);
  }
  return value;
}

function strictKeys(
  value: JsonRecord,
  expected: readonly string[],
  label: string,
): void {
  const actual = Object.keys(value).sort();
  const canonical = [...expected].sort();
  if (JSON.stringify(actual) !== JSON.stringify(canonical)) {
    fail(
      "COMMERCIAL_ASSET_POLICY_INVALID",
      `${label} must contain exactly: ${canonical.join(", ")}`,
    );
  }
}

function stringValue(value: unknown, label: string): string {
  if (typeof value !== "string" || value.length === 0) {
    fail("COMMERCIAL_ASSET_POLICY_INVALID", `${label} must be a non-empty string`);
  }
  return value;
}

function stringArray(value: unknown, label: string): readonly string[] {
  if (!Array.isArray(value)) {
    fail("COMMERCIAL_ASSET_POLICY_INVALID", `${label} must be an array`);
  }
  const output = value.map((entry, index) =>
    stringValue(entry, `${label}[${index}]`)
  );
  const seen = new Set<string>();
  for (const entry of output) {
    if (seen.has(entry)) {
      fail("COMMERCIAL_ASSET_DUPLICATE", `${label} contains duplicate value: ${entry}`);
    }
    seen.add(entry);
  }
  return output;
}

function classificationValue(
  value: unknown,
  label: string,
): CommercialAssetClassification {
  if (typeof value !== "string" ||
    !COMMERCIAL_ASSET_CLASSIFICATIONS.includes(
      value as CommercialAssetClassification,
    )) {
    fail(
      "COMMERCIAL_ASSET_POLICY_INVALID",
      `${label} must be one of ${COMMERCIAL_ASSET_CLASSIFICATIONS.join(", ")}`,
    );
  }
  return value as CommercialAssetClassification;
}

function mediaTypeValue(
  value: unknown,
  label: string,
): CommercialMediaType | null {
  if (value === null) return null;
  if (typeof value !== "string" ||
    !COMMERCIAL_MEDIA_TYPES.includes(value as CommercialMediaType)) {
    fail(
      "COMMERCIAL_ASSET_POLICY_INVALID",
      `${label} must be null or one of ${COMMERCIAL_MEDIA_TYPES.join(", ")}`,
    );
  }
  return value as CommercialMediaType;
}

function sha256Value(value: unknown, label: string): string {
  if (typeof value !== "string" || !/^[0-9a-f]{64}$/.test(value)) {
    fail(
      "COMMERCIAL_ASSET_POLICY_INVALID",
      `${label} must be a lowercase SHA-256 digest`,
    );
  }
  return value;
}

function caseKey(path: string): string {
  return path.normalize("NFC").toLowerCase();
}

export function assertCommercialRelativePath(
  value: string,
  label = "commercial asset path",
): void {
  if (!value || isAbsolute(value) || value.includes("\\") ||
    /^[a-zA-Z]:\//.test(value) || value.includes("\0") ||
    value !== value.normalize("NFC")) {
    fail(
      "COMMERCIAL_ASSET_PATH_INVALID",
      `${label} is not a canonical relative POSIX path: ${value}`,
      value,
    );
  }
  const parts = value.split("/");
  const windowsDevice = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?$/i;
  if (parts.some((part) =>
    !part || part === "." || part === ".." ||
    /[\u0000-\u001f\u007f:]/.test(part) || /[ .]$/.test(part) ||
    windowsDevice.test(part)
  )) {
    fail(
      "COMMERCIAL_ASSET_PATH_INVALID",
      `${label} contains an unsafe segment: ${value}`,
      value,
    );
  }
}

function profileId(value: string, label: string): void {
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value)) {
    fail(
      "COMMERCIAL_ASSET_POLICY_INVALID",
      `${label} is not a canonical profile identifier: ${value}`,
    );
  }
}

function themeId(value: string, label: string): void {
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value)) {
    fail(
      "COMMERCIAL_ASSET_POLICY_INVALID",
      `${label} is not a canonical theme identifier: ${value}`,
    );
  }
}

function parseFile(value: unknown, index: number): CommercialAssetFile {
  const input = record(value, `files[${index}]`);
  strictKeys(
    input,
    ["path", "classification", "sha256", "mediaType", "releaseTargets"],
    `files[${index}]`,
  );
  const path = stringValue(input.path, `files[${index}].path`);
  assertCommercialRelativePath(path, `files[${index}].path`);
  return {
    path,
    classification: classificationValue(
      input.classification,
      `files[${index}].classification`,
    ),
    sha256: sha256Value(input.sha256, `files[${index}].sha256`),
    mediaType: mediaTypeValue(input.mediaType, `files[${index}].mediaType`),
    releaseTargets: stringArray(
      input.releaseTargets,
      `files[${index}].releaseTargets`,
    ),
  };
}

function parseTheme(value: unknown, index: number): CommercialTheme {
  const input = record(value, `themes[${index}]`);
  strictKeys(
    input,
    ["id", "path", "classification", "releaseTargets"],
    `themes[${index}]`,
  );
  const id = stringValue(input.id, `themes[${index}].id`);
  themeId(id, `themes[${index}].id`);
  const path = stringValue(input.path, `themes[${index}].path`);
  assertCommercialRelativePath(path, `themes[${index}].path`);
  if (!path.startsWith("themes/") || path === "themes") {
    fail(
      "COMMERCIAL_ASSET_POLICY_INVALID",
      `themes[${index}].path must be below themes/: ${path}`,
      path,
    );
  }
  return {
    id,
    path,
    classification: classificationValue(
      input.classification,
      `themes[${index}].classification`,
    ),
    releaseTargets: stringArray(
      input.releaseTargets,
      `themes[${index}].releaseTargets`,
    ),
  };
}

function parseProfile(value: unknown, id: string): CommercialReleaseProfile {
  const input = record(value, `profiles.${id}`);
  strictKeys(
    input,
    ["assetPaths", "themeIds", "rootNotices"],
    `profiles.${id}`,
  );
  const assetPaths = stringArray(input.assetPaths, `profiles.${id}.assetPaths`);
  const rootNotices = stringArray(input.rootNotices, `profiles.${id}.rootNotices`);
  for (const path of [...assetPaths, ...rootNotices]) {
    assertCommercialRelativePath(path, `profiles.${id} path`);
  }
  const themeIds = stringArray(input.themeIds, `profiles.${id}.themeIds`);
  themeIds.forEach((entry) => themeId(entry, `profiles.${id}.themeIds`));
  return { assetPaths, themeIds, rootNotices };
}

function assertNoPathDuplicates(
  values: readonly string[],
  label: string,
): void {
  const exact = new Set<string>();
  const folded = new Map<string, string>();
  for (const value of values) {
    if (exact.has(value)) {
      fail("COMMERCIAL_ASSET_DUPLICATE", `${label} contains duplicate path: ${value}`, value);
    }
    exact.add(value);
    const key = caseKey(value);
    const previous = folded.get(key);
    if (previous && previous !== value) {
      fail(
        "COMMERCIAL_ASSET_CASE_COLLISION",
        `${label} contains case-colliding paths: ${previous} and ${value}`,
        value,
      );
    }
    folded.set(key, value);
  }
}

function isWithinPath(root: string, path: string): boolean {
  const foldedRoot = caseKey(root);
  const foldedPath = caseKey(path);
  return foldedPath === foldedRoot || foldedPath.startsWith(`${foldedRoot}/`);
}

function assertMonitoredRoots(roots: readonly string[]): void {
  assertNoPathDuplicates(roots, "monitoredRoots");
  for (const [index, root] of roots.entries()) {
    assertCommercialRelativePath(root, `monitoredRoots[${index}]`);
  }
  for (let left = 0; left < roots.length; left += 1) {
    for (let right = left + 1; right < roots.length; right += 1) {
      if (isWithinPath(roots[left]!, roots[right]!) ||
        isWithinPath(roots[right]!, roots[left]!)) {
        fail(
          "COMMERCIAL_ASSET_POLICY_INVALID",
          `monitoredRoots must not overlap: ${roots[left]} and ${roots[right]}`,
        );
      }
    }
  }
}

export function parseCommercialAssetPolicy(value: unknown): CommercialAssetPolicy {
  const input = record(value, "commercial asset policy");
  strictKeys(
    input,
    ["schemaVersion", "monitoredRoots", "files", "themes", "profiles"],
    "commercial asset policy",
  );
  if (input.schemaVersion !== 1) {
    fail("COMMERCIAL_ASSET_POLICY_INVALID", "schemaVersion must be 1");
  }
  const monitoredRoots = stringArray(input.monitoredRoots, "monitoredRoots");
  if (monitoredRoots.length === 0) {
    fail("COMMERCIAL_ASSET_POLICY_INVALID", "monitoredRoots must not be empty");
  }
  assertMonitoredRoots(monitoredRoots);
  exactStringList(
    monitoredRoots,
    REQUIRED_COMMERCIAL_MONITORED_ROOTS,
    "monitoredRoots",
    "COMMERCIAL_ASSET_POLICY_INVALID",
  );
  if (!Array.isArray(input.files) || !Array.isArray(input.themes)) {
    fail("COMMERCIAL_ASSET_POLICY_INVALID", "files and themes must be arrays");
  }
  const files = input.files.map(parseFile);
  const themes = input.themes.map(parseTheme);
  if (files.length === 0) {
    fail("COMMERCIAL_ASSET_POLICY_INVALID", "files must not be empty");
  }
  assertNoPathDuplicates(files.map((entry) => entry.path), "files");
  assertNoPathDuplicates(themes.map((entry) => entry.path), "themes");
  const themeIds = themes.map((entry) => entry.id);
  if (new Set(themeIds).size !== themeIds.length) {
    fail("COMMERCIAL_ASSET_DUPLICATE", "themes contains a duplicate theme ID");
  }
  for (let left = 0; left < themes.length; left += 1) {
    for (let right = left + 1; right < themes.length; right += 1) {
      if (isWithinPath(themes[left]!.path, themes[right]!.path) ||
        isWithinPath(themes[right]!.path, themes[left]!.path)) {
        fail(
          "COMMERCIAL_ASSET_POLICY_INVALID",
          `Commercial theme paths must not overlap: ${themes[left]!.path} and ${themes[right]!.path}`,
        );
      }
    }
  }
  for (const theme of themes) {
    if (!monitoredRoots.some((root) => isWithinPath(root, theme.path))) {
      fail(
        "COMMERCIAL_ASSET_POLICY_INVALID",
        `Commercial theme is outside monitoredRoots: ${theme.path}`,
        theme.path,
      );
    }
  }

  const profilesInput = record(input.profiles, "profiles");
  const profiles: Record<string, CommercialReleaseProfile> = {};
  for (const [id, profileValue] of Object.entries(profilesInput)) {
    profileId(id, "profile ID");
    profiles[id] = parseProfile(profileValue, id);
  }
  if (!profiles[DESKTOP_COMMERCIAL_PROFILE]) {
    fail(
      "COMMERCIAL_ASSET_PROFILE_INVALID",
      `profiles must define ${DESKTOP_COMMERCIAL_PROFILE}`,
    );
  }

  const profileNames = new Set(Object.keys(profiles));
  for (const entry of [...files, ...themes]) {
    for (const target of entry.releaseTargets) {
      if (!profileNames.has(target)) {
        fail(
          "COMMERCIAL_ASSET_PROFILE_INVALID",
          `Unknown release target ${target} on ${"id" in entry ? entry.id : entry.path}`,
        );
      }
    }
    if (entry.classification !== "jinmoskin-distributable" &&
      entry.releaseTargets.length > 0) {
      fail(
        "COMMERCIAL_ASSET_TARGET_FORBIDDEN",
        `${"id" in entry ? entry.id : entry.path} is ${entry.classification} and cannot have release targets`,
        "path" in entry ? entry.path : undefined,
      );
    }
  }

  const hashClasses = new Map<string, CommercialAssetClassification>();
  for (const file of files) {
    const previous = hashClasses.get(file.sha256);
    if (previous && previous !== file.classification) {
      fail(
        "COMMERCIAL_ASSET_POLICY_INVALID",
        `SHA-256 ${file.sha256} is assigned conflicting classifications`,
        file.path,
      );
    }
    hashClasses.set(file.sha256, file.classification);
  }

  const policy: CommercialAssetPolicy = {
    schemaVersion: 1,
    monitoredRoots,
    files,
    themes,
    profiles,
  };
  for (const id of Object.keys(profiles)) getCommercialAssetProfile(policy, id);
  return policy;
}

export async function readCommercialAssetPolicy(
  workspaceRoot = ".",
  policyPath = COMMERCIAL_ASSET_POLICY_PATH,
): Promise<CommercialAssetPolicy> {
  const path = isAbsolute(policyPath)
    ? policyPath
    : resolve(workspaceRoot, ...policyPath.split("/"));
  let contents: string;
  try {
    contents = await readFile(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      fail(
        "COMMERCIAL_ASSET_MISSING",
        `Commercial asset policy is missing: ${path}`,
        policyPath,
      );
    }
    throw error;
  }
  try {
    return parseCommercialAssetPolicy(JSON.parse(contents));
  } catch (error) {
    if (error instanceof CommercialAssetError) throw error;
    fail(
      "COMMERCIAL_ASSET_POLICY_INVALID",
      `Commercial asset policy is not valid JSON: ${path}`,
      policyPath,
    );
  }
}

function requireDistributableFile(
  fileByPath: ReadonlyMap<string, CommercialAssetFile>,
  path: string,
  target: string,
  label: string,
): CommercialAssetFile {
  const file = fileByPath.get(path);
  if (!file) {
    fail(
      "COMMERCIAL_ASSET_PROFILE_INVALID",
      `${label} references an unknown file: ${path}`,
      path,
    );
  }
  if (file.classification !== "jinmoskin-distributable" ||
    !file.releaseTargets.includes(target)) {
    fail(
      "COMMERCIAL_ASSET_PROFILE_INVALID",
      `${label} must reference a distributable file targeted to ${target}: ${path}`,
      path,
    );
  }
  return file;
}

export function getCommercialAssetProfile(
  policy: CommercialAssetPolicy,
  id = DESKTOP_COMMERCIAL_PROFILE,
): ResolvedCommercialProfile {
  const profile = policy.profiles[id];
  if (!profile) {
    fail("COMMERCIAL_ASSET_PROFILE_INVALID", `Unknown commercial release profile: ${id}`);
  }
  const fileByPath = new Map(policy.files.map((file) => [file.path, file]));
  const themeById = new Map(policy.themes.map((theme) => [theme.id, theme]));
  assertNoPathDuplicates(
    [...profile.assetPaths, ...profile.rootNotices],
    `profiles.${id} direct references`,
  );
  const assetFiles = profile.assetPaths.map((path) =>
    requireDistributableFile(fileByPath, path, id, `profiles.${id}.assetPaths`)
  );
  const rootNoticeFiles = profile.rootNotices.map((path) => {
    if (path.includes("/")) {
      fail(
        "COMMERCIAL_ASSET_PROFILE_INVALID",
        `Root notice must be at the workspace root: ${path}`,
        path,
      );
    }
    return requireDistributableFile(
      fileByPath,
      path,
      id,
      `profiles.${id}.rootNotices`,
    );
  });
  if (id === DESKTOP_COMMERCIAL_PROFILE) {
    if (profile.assetPaths.length === 0 || profile.themeIds.length === 0) {
      fail(
        "COMMERCIAL_ASSET_PROFILE_INVALID",
        `${id} must declare at least one asset path and theme ID`,
      );
    }
    for (const notice of REQUIRED_COMMERCIAL_ROOT_NOTICES) {
      if (!profile.rootNotices.includes(notice)) {
        fail(
          "COMMERCIAL_ASSET_PROFILE_INVALID",
          `${id} must include root notice ${notice}`,
          notice,
        );
      }
    }
  }

  const themes = profile.themeIds.map((themeName): ResolvedCommercialTheme => {
    const theme = themeById.get(themeName);
    if (!theme) {
      fail(
        "COMMERCIAL_ASSET_PROFILE_INVALID",
        `profiles.${id}.themeIds references an unknown theme: ${themeName}`,
      );
    }
    if (theme.classification !== "jinmoskin-distributable" ||
      !theme.releaseTargets.includes(id)) {
      fail(
        "COMMERCIAL_ASSET_PROFILE_INVALID",
        `Theme ${themeName} is not distributable for ${id}`,
        theme.path,
      );
    }
    const releaseFiles = policy.files.filter((file) =>
      isWithinPath(theme.path, file.path) && file.releaseTargets.includes(id)
    );
    const themeDocument = `${theme.path}/theme.json`;
    for (const required of [
      themeDocument,
      `${theme.path}/manifest.json`,
      `${theme.path}/LICENSE.md`,
      `${theme.path}/PROVENANCE.md`,
      `${theme.path}/preview.webp`,
    ]) {
      if (!releaseFiles.some((file) => file.path === required)) {
        fail(
          "COMMERCIAL_ASSET_PROFILE_INVALID",
          `Theme ${themeName} has no targeted ${required.slice(theme.path.length + 1)}`,
          required,
        );
      }
    }
    return {
      ...theme,
      catalogPath: theme.path.slice("themes/".length),
      releaseFiles,
    };
  });
  const selectedThemeIds = new Set(themes.map((theme) => theme.id));
  for (const theme of policy.themes) {
    if (theme.releaseTargets.includes(id) && !selectedThemeIds.has(theme.id)) {
      fail(
        "COMMERCIAL_ASSET_PROFILE_INVALID",
        `Theme targeted to ${id} is missing from profiles.${id}.themeIds: ${theme.id}`,
        theme.path,
      );
    }
  }

  const referenced = new Set([
    ...assetFiles.map((file) => file.path),
    ...rootNoticeFiles.map((file) => file.path),
    ...themes.flatMap((theme) => theme.releaseFiles.map((file) => file.path)),
  ]);
  const targeted = policy.files.filter((file) => file.releaseTargets.includes(id));
  for (const file of targeted) {
    if (!referenced.has(file.path)) {
      fail(
        "COMMERCIAL_ASSET_PROFILE_INVALID",
        `Targeted file is not owned by ${id} assetPaths, rootNotices, or themes: ${file.path}`,
        file.path,
      );
    }
  }
  assertNoPathDuplicates([...referenced], `profiles.${id} resolved files`);
  return {
    id,
    assetFiles,
    themes,
    rootNoticeFiles,
    releaseFiles: targeted,
    derivedFiles: COMMERCIAL_DERIVED_PAYLOAD_FILES,
  };
}

export function sha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function startsWith(bytes: Uint8Array, signature: readonly number[]): boolean {
  return signature.every((value, index) => bytes[index] === value);
}

function binaryMediaType(bytes: Uint8Array): CommercialMediaType | null {
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
    return "image/png";
  }
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return "image/jpeg";
  if (startsWith(bytes, [0x52, 0x49, 0x46, 0x46]) &&
    String.fromCharCode(...bytes.slice(8, 12)) === "WEBP") {
    return "image/webp";
  }
  if (startsWith(bytes, [0x77, 0x4f, 0x46, 0x32])) return "font/woff2";
  return null;
}

function extensionMediaType(path: string): CommercialMediaType | null {
  const lower = path.toLowerCase();
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
  if (lower.endsWith(".webp")) return "image/webp";
  if (lower.endsWith(".svg")) return "image/svg+xml";
  if (lower.endsWith(".woff2")) return "font/woff2";
  return null;
}

function inferredMediaType(
  path: string,
  bytes: Uint8Array,
): CommercialMediaType | null {
  const extension = extensionMediaType(path);
  if (extension) return extension;
  const binary = binaryMediaType(bytes);
  if (binary) return binary;
  const prefix = new TextDecoder("utf-8")
    .decode(bytes.subarray(0, Math.min(bytes.length, 512)))
    .replace(/^\uFEFF/, "")
    .trimStart()
    .replace(/^<\?xml\s[^?]*\?>\s*/i, "");
  return /^<svg(?:\s|>)/i.test(prefix) ? "image/svg+xml" : null;
}

function decodeUtf8(bytes: Uint8Array, path: string): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    fail(
      "COMMERCIAL_ASSET_MEDIA_INVALID",
      `Distributable SVG is not valid UTF-8: ${path}`,
      path,
    );
  }
}

function validateSvg(bytes: Uint8Array, path: string): void {
  const svg = decodeUtf8(bytes, path)
    .replace(/^\uFEFF/, "")
    .trim()
    .replace(/^<\?xml\s[^?]*\?>\s*/i, "");
  if (!/^<svg(?:\s|>)/i.test(svg) || !/<\/svg>\s*$/i.test(svg)) {
    fail(
      "COMMERCIAL_ASSET_MEDIA_INVALID",
      `Distributable SVG must be a standalone <svg> document: ${path}`,
      path,
    );
  }
  if (/<\s*script\b|\bon[a-z][\w:-]*\s*=/i.test(svg)) {
    fail(
      "COMMERCIAL_ASSET_MEDIA_INVALID",
      `Distributable SVG contains script or an event handler: ${path}`,
      path,
    );
  }
  if (/<\s*(?:text|font|font-face)\b|@font-face|\bfont(?:-family)?\s*:/i.test(svg)) {
    fail(
      "COMMERCIAL_ASSET_MEDIA_INVALID",
      `Distributable SVG must not contain text or font dependencies: ${path}`,
      path,
    );
  }
  if (/<\s*foreignObject\b|<!DOCTYPE|<!ENTITY|<\?xml-stylesheet\b|@import\b/i.test(svg)) {
    fail(
      "COMMERCIAL_ASSET_MEDIA_INVALID",
      `Distributable SVG contains external-document capable markup: ${path}`,
      path,
    );
  }
  const href = /\b(?:href|xlink:href)\s*=\s*(["'])(.*?)\1/gis;
  for (const match of svg.matchAll(href)) {
    if (!match[2]!.startsWith("#")) {
      fail(
        "COMMERCIAL_ASSET_MEDIA_INVALID",
        `Distributable SVG contains a remote or embedded href: ${path}`,
        path,
      );
    }
  }
  const cssUrl = /url\(\s*(["']?)(.*?)\1\s*\)/gis;
  for (const match of svg.matchAll(cssUrl)) {
    if (!match[2]!.startsWith("#")) {
      fail(
        "COMMERCIAL_ASSET_MEDIA_INVALID",
        `Distributable SVG contains a remote or embedded CSS URL: ${path}`,
        path,
      );
    }
  }
}

function validateDistributableMedia(
  file: CommercialAssetFile,
  bytes: Uint8Array,
): void {
  if (file.classification !== "jinmoskin-distributable") return;
  const expected = extensionMediaType(file.path);
  const binary = binaryMediaType(bytes);
  const text = expected === "image/svg+xml" ? "image/svg+xml" : null;
  const actual = binary ?? text;
  if (expected === null) {
    if (file.mediaType !== null || binary !== null) {
      fail(
        "COMMERCIAL_ASSET_MEDIA_INVALID",
        `Distributable media must use an approved extension: ${file.path}`,
        file.path,
      );
    }
    return;
  }
  if (file.mediaType !== expected || actual !== expected) {
    fail(
      "COMMERCIAL_ASSET_MEDIA_INVALID",
      `Distributable media mismatch for ${file.path}: extension=${expected}, declared=${file.mediaType ?? "none"}, actual=${actual ?? "unknown"}`,
      file.path,
    );
  }
  if (expected === "image/svg+xml") validateSvg(bytes, file.path);
}

function portablePath(path: string): string {
  return path.split(sep).join("/");
}

async function inspectPath(path: string, relativePath: string): Promise<"file" | "directory"> {
  let info;
  try {
    info = await lstat(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      fail(
        "COMMERCIAL_ASSET_MISSING",
        `Commercial asset path is missing: ${relativePath}`,
        relativePath,
      );
    }
    throw error;
  }
  if (info.isSymbolicLink()) {
    fail(
      "COMMERCIAL_ASSET_SYMLINK",
      `Commercial asset policy does not allow symbolic links: ${relativePath}`,
      relativePath,
    );
  }
  if (info.isFile()) return "file";
  if (info.isDirectory()) return "directory";
  fail(
    "COMMERCIAL_ASSET_PATH_INVALID",
    `Commercial asset path is not a regular file or directory: ${relativePath}`,
    relativePath,
  );
}

async function walkRegularFiles(
  absoluteRoot: string,
  workspaceRoot: string,
): Promise<string[]> {
  const relativeRoot = portablePath(relative(workspaceRoot, absoluteRoot));
  if (await inspectPath(absoluteRoot, relativeRoot) !== "directory") {
    fail(
      "COMMERCIAL_ASSET_PATH_INVALID",
      `Monitored root is not a directory: ${relativeRoot}`,
      relativeRoot,
    );
  }
  const files: string[] = [];
  const visit = async (directory: string): Promise<void> => {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const absolute = join(directory, entry.name);
      const relativePath = portablePath(relative(workspaceRoot, absolute));
      const type = await inspectPath(absolute, relativePath);
      if (type === "directory") await visit(absolute);
      else files.push(relativePath);
    }
  };
  await visit(absoluteRoot);
  return files.sort();
}

async function readVerifiedFile(
  root: string,
  file: CommercialAssetFile,
): Promise<Uint8Array> {
  const absolute = join(root, ...file.path.split("/"));
  if (await inspectPath(absolute, file.path) !== "file") {
    fail(
      "COMMERCIAL_ASSET_PATH_INVALID",
      `Commercial asset entry is not a regular file: ${file.path}`,
      file.path,
    );
  }
  const bytes = await readFile(absolute);
  const actual = sha256(bytes);
  if (actual !== file.sha256) {
    fail(
      "COMMERCIAL_ASSET_HASH_MISMATCH",
      `Commercial asset SHA-256 mismatch for ${file.path}`,
      file.path,
    );
  }
  validateDistributableMedia(file, bytes);
  return bytes;
}

const THEME_SIDECAR_FILES = new Set([
  "manifest.json",
  "LICENSE.md",
  "PROVENANCE.md",
]);

function themeValidationFailure(
  code: CommercialAssetErrorCode,
  message: string,
  path: string,
): never {
  fail(code, message, path);
}

function collectThemeAssetPaths(
  value: unknown,
  output: string[],
  code: CommercialAssetErrorCode,
  themePath: string,
): void {
  if (typeof value === "string") {
    try {
      assertCommercialRelativePath(value, "theme asset path");
    } catch {
      themeValidationFailure(
        code,
        `Commercial theme contains a non-local asset path: ${value}`,
        `${themePath}/theme.json`,
      );
    }
    output.push(value);
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((entry) => collectThemeAssetPaths(
      entry,
      output,
      code,
      themePath,
    ));
    return;
  }
  if (isRecord(value)) {
    Object.values(value).forEach((entry) => collectThemeAssetPaths(
      entry,
      output,
      code,
      themePath,
    ));
    return;
  }
  if (value !== undefined && value !== null) {
    themeValidationFailure(
      code,
      "Commercial theme assets must contain only local path strings",
      `${themePath}/theme.json`,
    );
  }
}

async function validateCommercialThemeFiles(
  root: string,
  theme: ResolvedCommercialTheme,
  code: CommercialAssetErrorCode,
): Promise<void> {
  const absoluteDirectory = join(root, ...theme.path.split("/"));
  if (await inspectPath(absoluteDirectory, theme.path) !== "directory") {
    themeValidationFailure(
      code,
      `Commercial theme path is not a directory: ${theme.path}`,
      theme.path,
    );
  }
  const themeDocumentPath = `${theme.path}/theme.json`;
  let themeDocument: unknown;
  try {
    themeDocument = JSON.parse(await readFile(
      join(absoluteDirectory, "theme.json"),
      "utf8",
    ));
  } catch {
    themeValidationFailure(
      code,
      `Commercial theme has no valid theme.json: ${theme.id}`,
      themeDocumentPath,
    );
  }
  if (!isRecord(themeDocument) || themeDocument.id !== theme.id ||
    typeof themeDocument.version !== "string" || !themeDocument.version) {
    themeValidationFailure(
      code,
      `Commercial theme ID does not match theme.json: ${theme.id}`,
      themeDocumentPath,
    );
  }
  if (!isRecord(themeDocument.rights) || themeDocument.rights.localOnly !== false ||
    typeof themeDocument.rights.licenseId !== "string" ||
    !themeDocument.rights.licenseId ||
    typeof themeDocument.rights.attribution !== "string" ||
    !themeDocument.rights.attribution) {
    themeValidationFailure(
      code,
      `Commercial theme rights are incomplete: ${theme.id}`,
      themeDocumentPath,
    );
  }
  const assetPaths: string[] = [];
  collectThemeAssetPaths(
    themeDocument.assets,
    assetPaths,
    code,
    theme.path,
  );
  assertNoPathDuplicates(assetPaths, `theme ${theme.id} asset paths`);

  const manifestPath = `${theme.path}/manifest.json`;
  let manifest: unknown;
  try {
    manifest = JSON.parse(await readFile(
      join(absoluteDirectory, "manifest.json"),
      "utf8",
    ));
  } catch {
    themeValidationFailure(
      code,
      `Commercial theme has no valid manifest.json: ${theme.id}`,
      manifestPath,
    );
  }
  if (!isRecord(manifest)) {
    themeValidationFailure(code, `Commercial theme manifest is invalid: ${theme.id}`, manifestPath);
  }
  const manifestKeys = Object.keys(manifest).sort();
  if (JSON.stringify(manifestKeys) !== JSON.stringify([
    "files",
    "schemaVersion",
    "themeId",
    "themeVersion",
  ])) {
    themeValidationFailure(
      code,
      `Commercial theme manifest fields are invalid: ${theme.id}`,
      manifestPath,
    );
  }
  if (manifest.schemaVersion !== 1 || manifest.themeId !== theme.id ||
    manifest.themeVersion !== themeDocument.version || !isRecord(manifest.files)) {
    themeValidationFailure(
      code,
      `Commercial theme manifest identity is invalid: ${theme.id}`,
      manifestPath,
    );
  }
  const manifestFiles = manifest.files as JsonRecord;
  const declaredManifestPaths = Object.keys(manifestFiles).sort();
  assertNoPathDuplicates(declaredManifestPaths, `theme ${theme.id} manifest files`);
  for (const path of declaredManifestPaths) {
    assertCommercialRelativePath(path, `theme ${theme.id} manifest file`);
  }
  const expectedManifestPaths = [
    "theme.json",
    "preview.webp",
    ...assetPaths,
  ].sort();
  exactStringList(
    declaredManifestPaths,
    expectedManifestPaths,
    `Theme ${theme.id} manifest file list`,
    code,
  );
  const targetedThemePaths = theme.releaseFiles
    .map((file) => file.path.slice(theme.path.length + 1))
    .filter((path) => !THEME_SIDECAR_FILES.has(path))
    .sort();
  exactStringList(
    targetedThemePaths,
    expectedManifestPaths,
    `Theme ${theme.id} targeted file list`,
    code,
  );
  for (const path of declaredManifestPaths) {
    const metadata = manifestFiles[path];
    if (!isRecord(metadata) || !Number.isSafeInteger(metadata.bytes) ||
      (metadata.bytes as number) < 0 || typeof metadata.sha256 !== "string" ||
      !/^[0-9a-f]{64}$/.test(metadata.sha256)) {
      themeValidationFailure(
        code,
        `Commercial theme manifest metadata is invalid: ${theme.id}/${path}`,
        manifestPath,
      );
    }
    const bytes = await readFile(join(absoluteDirectory, ...path.split("/")));
    if (bytes.length !== metadata.bytes || sha256(bytes) !== metadata.sha256) {
      themeValidationFailure(
        code,
        `Commercial theme manifest checksum mismatch: ${theme.id}/${path}`,
        `${theme.path}/${path}`,
      );
    }
  }
}

export async function verifyCommercialAssetSource(options: {
  readonly workspaceRoot?: string;
  readonly policyPath?: string;
  readonly profile?: string;
} = {}): Promise<CommercialSourceVerification> {
  const workspaceRoot = resolve(options.workspaceRoot ?? ".");
  const policy = await readCommercialAssetPolicy(
    workspaceRoot,
    options.policyPath ?? COMMERCIAL_ASSET_POLICY_PATH,
  );
  const profile = getCommercialAssetProfile(
    policy,
    options.profile ?? DESKTOP_COMMERCIAL_PROFILE,
  );
  const discovered: string[] = [];
  for (const root of policy.monitoredRoots) {
    discovered.push(...await walkRegularFiles(
      join(workspaceRoot, ...root.split("/")),
      workspaceRoot,
    ));
  }
  assertNoPathDuplicates(discovered, "monitored filesystem");
  const declared = new Set(policy.files.map((file) => file.path));
  for (const path of discovered) {
    if (!declared.has(path)) {
      fail(
        "COMMERCIAL_ASSET_UNKNOWN",
        `File below a monitored root is not classified: ${path}`,
        path,
      );
    }
  }
  const discoveredSet = new Set(discovered);
  for (const file of policy.files) {
    if (policy.monitoredRoots.some((root) => isWithinPath(root, file.path)) &&
      !discoveredSet.has(file.path)) {
      fail(
        "COMMERCIAL_ASSET_MISSING",
        `Classified file below a monitored root is missing: ${file.path}`,
        file.path,
      );
    }
    await readVerifiedFile(workspaceRoot, file);
  }
  for (const theme of profile.themes) {
    await validateCommercialThemeFiles(
      workspaceRoot,
      theme,
      "COMMERCIAL_ASSET_PROFILE_INVALID",
    );
  }
  let catalog: unknown;
  try {
    catalog = JSON.parse(await readFile(
      join(workspaceRoot, "themes", "catalog.json"),
      "utf8",
    ));
  } catch {
    fail(
      "COMMERCIAL_ASSET_PROFILE_INVALID",
      "Commercial source is missing a valid themes/catalog.json",
      "themes/catalog.json",
    );
  }
  createCommercialThemeCatalog(catalog, profile);
  return {
    policy,
    profile,
    filesVerified: policy.files.length,
    distributableFiles: policy.files.filter((file) =>
      file.classification === "jinmoskin-distributable"
    ).length,
  };
}

interface PayloadManifest {
  readonly themes: readonly string[];
  readonly files: Readonly<Record<string, { readonly bytes: number; readonly sha256: string }>>;
}

function parsePayloadManifest(value: unknown): PayloadManifest {
  if (!isRecord(value) || !Array.isArray(value.themes) || !isRecord(value.files)) {
    fail(
      "COMMERCIAL_PAYLOAD_MANIFEST_INVALID",
      "Release manifest must contain themes and files",
      "release-manifest.json",
    );
  }
  const themes = value.themes.map((entry, index) => {
    if (typeof entry !== "string") {
      fail(
        "COMMERCIAL_PAYLOAD_MANIFEST_INVALID",
        `Release manifest theme ${index} is invalid`,
        "release-manifest.json",
      );
    }
    return entry;
  });
  const files: Record<string, { bytes: number; sha256: string }> = {};
  const paths = Object.keys(value.files);
  assertNoPathDuplicates(paths, "release manifest files");
  for (const [path, metadataValue] of Object.entries(value.files)) {
    assertCommercialRelativePath(path, "release manifest file");
    if (!isRecord(metadataValue) ||
      !Number.isSafeInteger(metadataValue.bytes) ||
      (metadataValue.bytes as number) < 0 ||
      typeof metadataValue.sha256 !== "string" ||
      !/^[0-9a-f]{64}$/.test(metadataValue.sha256)) {
      fail(
        "COMMERCIAL_PAYLOAD_MANIFEST_INVALID",
        `Release manifest metadata is invalid: ${path}`,
        path,
      );
    }
    files[path] = {
      bytes: metadataValue.bytes as number,
      sha256: metadataValue.sha256,
    };
  }
  return { themes, files };
}

function exactStringList(
  actual: readonly string[],
  expected: readonly string[],
  label: string,
  code: CommercialAssetErrorCode,
): void {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    fail(
      code,
      `${label} mismatch: expected [${expected.join(", ")}], received [${actual.join(", ")}]`,
    );
  }
}

/**
 * Builds the catalog that is safe to stage for a commercial profile. The
 * source catalog may also contain upstream fixtures or development demos;
 * callers must stage this filtered value instead of copying it verbatim.
 */
export function createCommercialThemeCatalog(
  value: unknown,
  profile: ResolvedCommercialProfile,
): {
  readonly schemaVersion: number;
  readonly builtins: readonly JsonRecord[];
  readonly recipes: readonly [];
} {
  if (!isRecord(value) || !Number.isSafeInteger(value.schemaVersion) ||
    (value.schemaVersion as number) < 1 || !Array.isArray(value.builtins) ||
    !Array.isArray(value.recipes)) {
    fail(
      "COMMERCIAL_ASSET_PROFILE_INVALID",
      "Source theme catalog must contain schemaVersion, builtins, and recipes",
      "themes/catalog.json",
    );
  }
  const byId = new Map<string, JsonRecord>();
  for (const [index, entry] of value.builtins.entries()) {
    if (!isRecord(entry) || typeof entry.id !== "string" ||
      typeof entry.path !== "string") {
      fail(
        "COMMERCIAL_ASSET_PROFILE_INVALID",
        `Source theme catalog entry ${index} is invalid`,
        "themes/catalog.json",
      );
    }
    if (byId.has(entry.id)) {
      fail(
        "COMMERCIAL_ASSET_DUPLICATE",
        `Source theme catalog contains duplicate ID: ${entry.id}`,
        "themes/catalog.json",
      );
    }
    byId.set(entry.id, entry);
  }
  const builtins = profile.themes.map((theme) => {
    const entry = byId.get(theme.id);
    if (!entry || entry.path !== theme.catalogPath) {
      fail(
        "COMMERCIAL_ASSET_PROFILE_INVALID",
        `Source theme catalog is missing approved theme ${theme.id} at ${theme.catalogPath}`,
        "themes/catalog.json",
      );
    }
    return { ...entry };
  });
  return {
    schemaVersion: value.schemaVersion as number,
    builtins,
    recipes: [],
  };
}

function parsePayloadCatalog(
  value: unknown,
  profile: ResolvedCommercialProfile,
  code: CommercialAssetErrorCode = "COMMERCIAL_PAYLOAD_CATALOG_INVALID",
): void {
  if (!isRecord(value) || !Array.isArray(value.builtins) ||
    !Array.isArray(value.recipes) || value.recipes.length !== 0) {
    fail(
      code,
      "Commercial payload catalog must contain builtins and no recipes",
      "themes/catalog.json",
    );
  }
  const actualIds: string[] = [];
  for (const [index, entryValue] of value.builtins.entries()) {
    if (!isRecord(entryValue) || typeof entryValue.id !== "string" ||
      typeof entryValue.path !== "string") {
      fail(
        code,
        `Commercial payload catalog entry ${index} is invalid`,
        "themes/catalog.json",
      );
    }
    const theme = profile.themes[index];
    if (!theme || entryValue.id !== theme.id || entryValue.path !== theme.catalogPath) {
      fail(
        code,
        `Commercial payload catalog entry is not approved: ${entryValue.id}`,
        "themes/catalog.json",
      );
    }
    actualIds.push(entryValue.id);
  }
  exactStringList(
    actualIds,
    profile.themes.map((theme) => theme.id),
    "Commercial payload catalog theme IDs",
    code,
  );
}

export async function verifyCommercialAssetPayload(options: {
  readonly workspaceRoot?: string;
  readonly policyPath?: string;
  readonly payloadRoot: string;
  readonly profile?: string;
  readonly verifySource?: boolean;
}): Promise<CommercialPayloadVerification> {
  const workspaceRoot = resolve(options.workspaceRoot ?? ".");
  const source = options.verifySource === false
    ? undefined
    : await verifyCommercialAssetSource({
      workspaceRoot,
      ...(options.policyPath ? { policyPath: options.policyPath } : {}),
      ...(options.profile ? { profile: options.profile } : {}),
    });
  const policy = source?.policy ?? await readCommercialAssetPolicy(
    workspaceRoot,
    options.policyPath ?? COMMERCIAL_ASSET_POLICY_PATH,
  );
  const profile = source?.profile ?? getCommercialAssetProfile(
    policy,
    options.profile ?? DESKTOP_COMMERCIAL_PROFILE,
  );
  const payloadRoot = resolve(options.payloadRoot);
  const payloadFiles = await walkRegularFiles(payloadRoot, payloadRoot);
  assertNoPathDuplicates(payloadFiles, "commercial payload");
  if (!payloadFiles.includes("release-manifest.json")) {
    fail(
      "COMMERCIAL_PAYLOAD_MANIFEST_INVALID",
      "Commercial payload is missing release-manifest.json",
      "release-manifest.json",
    );
  }
  let manifest: PayloadManifest;
  try {
    manifest = parsePayloadManifest(JSON.parse(await readFile(
      join(payloadRoot, "release-manifest.json"),
      "utf8",
    )));
  } catch (error) {
    if (error instanceof CommercialAssetError) throw error;
    fail(
      "COMMERCIAL_PAYLOAD_MANIFEST_INVALID",
      "Commercial payload release-manifest.json is not valid JSON",
      "release-manifest.json",
    );
  }
  exactStringList(
    manifest.themes,
    profile.themes.map((theme) => theme.id),
    "Release manifest theme IDs",
    "COMMERCIAL_PAYLOAD_MANIFEST_INVALID",
  );
  const listed = Object.keys(manifest.files).sort();
  const actual = payloadFiles.filter((path) => path !== "release-manifest.json").sort();
  exactStringList(
    listed,
    actual,
    "Release manifest file list",
    "COMMERCIAL_PAYLOAD_MANIFEST_INVALID",
  );

  const policyByPath = new Map(policy.files.map((file) => [file.path, file]));
  const approvedByPath = new Map(profile.releaseFiles.map((file) => [file.path, file]));
  const derivedPaths = new Set<string>(profile.derivedFiles);
  const deniedHashes = new Set(policy.files
    .filter((file) => file.classification !== "jinmoskin-distributable")
    .map((file) => file.sha256));
  let assetsVerified = 0;
  for (const path of listed) {
    const bytes = await readFile(join(payloadRoot, ...path.split("/")));
    const digest = sha256(bytes);
    const expected = manifest.files[path]!;
    if (bytes.length !== expected.bytes || digest !== expected.sha256) {
      fail(
        "COMMERCIAL_PAYLOAD_MANIFEST_INVALID",
        `Release manifest checksum mismatch: ${path}`,
        path,
      );
    }
    const derived = derivedPaths.has(path);
    if (!derived && deniedHashes.has(digest)) {
      fail(
        "COMMERCIAL_PAYLOAD_HASH_FORBIDDEN",
        `Commercial payload contains non-distributable content: ${path}`,
        path,
      );
    }
    const classified = policyByPath.get(path);
    if (!derived && classified &&
      classified.classification !== "jinmoskin-distributable") {
      fail(
        "COMMERCIAL_PAYLOAD_ASSET_FORBIDDEN",
        `Commercial payload contains a non-distributable path: ${path}`,
        path,
      );
    }
    const monitored = policy.monitoredRoots.some((root) => isWithinPath(root, path));
    const approved = approvedByPath.get(path);
    if (!derived && classified && !approved) {
      fail(
        "COMMERCIAL_PAYLOAD_ASSET_UNAPPROVED",
        `Commercial payload contains a classified file outside ${profile.id}: ${path}`,
        path,
      );
    }
    if (!derived && monitored && !approved) {
      fail(
        "COMMERCIAL_PAYLOAD_ASSET_UNAPPROVED",
        `Commercial payload contains an unapproved monitored path: ${path}`,
        path,
      );
    }
    if (approved) {
      if (digest !== approved.sha256) {
        fail(
          "COMMERCIAL_ASSET_HASH_MISMATCH",
          `Commercial payload asset differs from its approved source: ${path}`,
          path,
        );
      }
      validateDistributableMedia(approved, bytes);
      assetsVerified += 1;
    } else if (!derived && inferredMediaType(path, bytes) !== null) {
      fail(
        "COMMERCIAL_PAYLOAD_ASSET_UNAPPROVED",
        `Commercial payload contains unapproved media: ${path}`,
        path,
      );
    }
  }
  for (const file of profile.releaseFiles) {
    if (!manifest.files[file.path]) {
      const notice = profile.rootNoticeFiles.some((entry) => entry.path === file.path);
      fail(
        notice
          ? "COMMERCIAL_PAYLOAD_NOTICE_MISSING"
          : "COMMERCIAL_PAYLOAD_ASSET_UNAPPROVED",
        `Commercial payload is missing approved file: ${file.path}`,
        file.path,
      );
    }
  }
  for (const notice of profile.rootNoticeFiles) {
    if (!actual.includes(notice.path)) {
      fail(
        "COMMERCIAL_PAYLOAD_NOTICE_MISSING",
        `Commercial payload is missing root notice: ${notice.path}`,
        notice.path,
      );
    }
  }
  for (const path of profile.derivedFiles) {
    if (!manifest.files[path]) {
      fail(
        "COMMERCIAL_PAYLOAD_CATALOG_INVALID",
        `Commercial payload is missing derived file: ${path}`,
        path,
      );
    }
  }
  let catalog: unknown;
  try {
    catalog = JSON.parse(await readFile(join(payloadRoot, "themes", "catalog.json"), "utf8"));
  } catch {
    fail(
      "COMMERCIAL_PAYLOAD_CATALOG_INVALID",
      "Commercial payload is missing a valid themes/catalog.json",
      "themes/catalog.json",
    );
  }
  parsePayloadCatalog(catalog, profile);
  for (const theme of profile.themes) {
    await validateCommercialThemeFiles(
      payloadRoot,
      theme,
      "COMMERCIAL_PAYLOAD_MANIFEST_INVALID",
    );
  }
  return {
    profile: profile.id,
    filesVerified: listed.length,
    assetsVerified,
    themesVerified: profile.themes.length,
  };
}
