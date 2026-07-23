import type { FastifyInstance } from "fastify";
import { createMarketApp } from "./app.js";
import { loadConfig, type MarketApiConfig } from "./config.js";
import {
  createMarketRuntime,
  type CreateMarketRuntimeOptions,
  type MarketRuntime,
} from "./runtime.js";

export * from "./app.js";
export * from "./config.js";
export * from "./runtime.js";
export * from "./schemas.js";

export interface CreatedMarketApi {
  readonly app: FastifyInstance;
  readonly runtime: MarketRuntime;
}

export interface CreateMarketApiOptions {
  readonly runtime?: CreateMarketRuntimeOptions;
  readonly logger?: boolean;
}

export async function createMarketApi(
  config: MarketApiConfig = loadConfig(),
  options: CreateMarketApiOptions = {},
): Promise<CreatedMarketApi> {
  const runtime = await createMarketRuntime(config, options.runtime);
  try {
    const app = createMarketApp({
      config,
      service: runtime.service,
      sessions: runtime.sessions,
      ...(options.logger === undefined ? {} : { logger: options.logger }),
      onClose: () => runtime.close(),
    });
    return { app, runtime };
  } catch (error) {
    runtime.close();
    throw error;
  }
}
