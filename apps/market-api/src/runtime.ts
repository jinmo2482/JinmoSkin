import {
  AdminSessionManager,
  loadForbiddenAssetHashes,
  MarketDatabase,
  MarketRepository,
  MarketService,
  MarketStorage,
} from "@open-chatgpt-skin/market-core";
import type { MarketApiConfig } from "./config.js";

export interface MarketRuntime {
  readonly config: MarketApiConfig;
  readonly database: MarketDatabase;
  readonly repository: MarketRepository;
  readonly storage: MarketStorage;
  readonly service: MarketService;
  readonly sessions: AdminSessionManager;
  close(): void;
}

export interface CreateMarketRuntimeOptions {
  readonly database?: MarketDatabase;
  readonly repository?: MarketRepository;
  readonly storage?: MarketStorage;
  readonly service?: MarketService;
  readonly sessions?: AdminSessionManager;
  readonly forbiddenAssetHashes?: ReadonlySet<string>;
  readonly initialize?: boolean;
  readonly closeDatabaseOnClose?: boolean;
}

export async function createMarketRuntime(
  config: MarketApiConfig,
  options: CreateMarketRuntimeOptions = {},
): Promise<MarketRuntime> {
  const serviceRepository = options.service?.repository;
  if (options.repository && serviceRepository && options.repository !== serviceRepository) {
    throw new Error("injected market service and repository must match");
  }
  const repositoryCandidate = options.repository ?? serviceRepository;
  const database = options.database ?? repositoryCandidate?.database ?? new MarketDatabase({
    path: config.databasePath,
    busyTimeoutMs: config.databaseBusyTimeoutMs,
  });
  const ownsDatabase = options.database === undefined && repositoryCandidate === undefined;
  if (repositoryCandidate && repositoryCandidate.database !== database) {
    if (ownsDatabase) database.close();
    throw new Error("injected market database and repository must match");
  }
  const repository = repositoryCandidate ?? new MarketRepository(database);
  const storage = options.storage ?? options.service?.storage ?? new MarketStorage({
    root: config.storagePath,
  });
  if (options.service && options.service.storage !== storage) {
    if (ownsDatabase) database.close();
    throw new Error("injected market service and storage must match");
  }

  let service = options.service;
  let sessions: AdminSessionManager;
  try {
    if (!service) {
      const forbiddenAssetHashes = options.forbiddenAssetHashes ??
        await loadForbiddenAssetHashes(config.commercialAssetsPath);
      service = new MarketService({ repository, storage, forbiddenAssetHashes });
    }
    if (options.initialize !== false) await service.initialize();
    sessions = options.sessions ?? new AdminSessionManager(database, {
      passwordHash: config.adminPasswordHash,
      sessionSecret: config.sessionSecret,
      sessionTtlMs: config.sessionTtlMs,
    });
  } catch (error) {
    if (ownsDatabase) database.close();
    throw error;
  }
  const closeDatabase = options.closeDatabaseOnClose ?? ownsDatabase;
  let closed = false;

  return {
    config,
    database,
    repository,
    storage,
    service,
    sessions,
    close(): void {
      if (closed) return;
      closed = true;
      if (closeDatabase) database.close();
    },
  };
}

export const createRuntime = createMarketRuntime;
