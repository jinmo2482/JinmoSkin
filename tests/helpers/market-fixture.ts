import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { strToU8, zipSync } from "fflate";
import {
  loadThemeDirectory,
  packTheme,
  type ValidatedThemeBundle,
} from "@open-chatgpt-skin/theme-core";
import {
  MarketDatabase,
  MarketRepository,
  MarketService,
  MarketStorage,
  loadForbiddenAssetHashes,
  type MarketServiceHooks,
  type MarketStorageHooks,
} from "@open-chatgpt-skin/market-core";

export interface MarketFixture {
  readonly root: string;
  readonly database: MarketDatabase;
  readonly repository: MarketRepository;
  readonly storage: MarketStorage;
  readonly service: MarketService;
  readonly archive: Uint8Array;
  readonly bundle: ValidatedThemeBundle;
  cleanup(): Promise<void>;
}

export const MARKET_TEST_REPOSITORY_ROOT = fileURLToPath(new URL("../../", import.meta.url));

export async function createMarketFixture(options: {
  readonly now?: () => Date;
  readonly serviceHooks?: MarketServiceHooks;
  readonly storageHooks?: MarketStorageHooks;
} = {}): Promise<MarketFixture> {
  const root = await mkdtemp(join(tmpdir(), "jinmoskin-market-test-"));
  const database = new MarketDatabase({ path: join(root, "market.sqlite") });
  const repository = new MarketRepository(database);
  const storage = new MarketStorage({ root: join(root, "storage"), hooks: options.storageHooks });
  const service = new MarketService({
    repository,
    storage,
    forbiddenAssetHashes: await loadForbiddenAssetHashes(
      resolve(MARKET_TEST_REPOSITORY_ROOT, "config/commercial-assets.json"),
    ),
    now: options.now,
    hooks: options.serviceHooks,
  });
  await service.initialize();
  const bundle = await loadThemeDirectory(
    resolve(MARKET_TEST_REPOSITORY_ROOT, "themes/builtin/jinmo-midnight"),
  );
  const archive = packTheme(bundle);
  return {
    root,
    database,
    repository,
    storage,
    service,
    archive,
    bundle,
    async cleanup() {
      database.close();
      await rm(root, { recursive: true, force: true });
    },
  };
}

function sha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

export function createTestArchive(
  theme: unknown,
  files: Readonly<Record<string, Uint8Array>>,
  options: { readonly corruptManifestHash?: boolean } = {},
): Uint8Array {
  const themeBytes = strToU8(JSON.stringify(theme));
  const content: Record<string, Uint8Array> = { "theme.json": themeBytes, ...files };
  const manifest = {
    schemaVersion: 1,
    themeId: typeof theme === "object" && theme !== null && "id" in theme ? theme.id : "invalid-theme",
    themeVersion: typeof theme === "object" && theme !== null && "version" in theme ? theme.version : "1.0.0",
    files: Object.fromEntries(Object.entries(content).map(([name, bytes], index) => [
      name,
      {
        bytes: bytes.byteLength,
        sha256: options.corruptManifestHash && index === 0 ? "0".repeat(64) : sha256(bytes),
      },
    ])),
  };
  return zipSync({ ...content, "manifest.json": strToU8(JSON.stringify(manifest)) });
}

export async function jinmoThemeValue(): Promise<Record<string, unknown>> {
  return JSON.parse(await readFile(
    resolve(MARKET_TEST_REPOSITORY_ROOT, "themes/builtin/jinmo-midnight/theme.json"),
    "utf8",
  )) as Record<string, unknown>;
}

export async function jinmoFiles(): Promise<Record<string, Uint8Array>> {
  return {
    "assets/background.webp": await readFile(resolve(
      MARKET_TEST_REPOSITORY_ROOT,
      "themes/builtin/jinmo-midnight/assets/background.webp",
    )),
    "preview.webp": await readFile(resolve(
      MARKET_TEST_REPOSITORY_ROOT,
      "themes/builtin/jinmo-midnight/preview.webp",
    )),
  };
}
