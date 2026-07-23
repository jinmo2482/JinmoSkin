#!/usr/bin/env node
import { resolve } from "node:path";
import { createMarketApi, loadConfig, type CreatedMarketApi } from "./index.js";

function loadDefaultEnvironmentFile(): void {
  try {
    process.loadEnvFile?.(resolve(process.env.INIT_CWD ?? process.cwd(), ".env"));
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return;
    throw error;
  }
}

async function main(): Promise<void> {
  loadDefaultEnvironmentFile();
  const config = loadConfig(process.env, process.env.INIT_CWD ?? process.cwd());
  let api: CreatedMarketApi | undefined;
  let closing = false;

  const shutdown = async (signal: NodeJS.Signals): Promise<void> => {
    if (closing) return;
    closing = true;
    if (api) {
      api.app.log.info({ signal }, "market API shutting down");
      await api.app.close();
    }
  };

  try {
    api = await createMarketApi(config);
    process.once("SIGINT", () => {
      void shutdown("SIGINT").catch(() => {
        process.exitCode = 1;
      });
    });
    process.once("SIGTERM", () => {
      void shutdown("SIGTERM").catch(() => {
        process.exitCode = 1;
      });
    });
    await api.app.listen({ host: config.host, port: config.port });
  } catch (error) {
    if (api) {
      api.app.log.fatal(
        { errorName: error instanceof Error ? error.name : "UnknownError" },
        "market API failed to start",
      );
      await api.app.close().catch(() => undefined);
    } else {
      process.stderr.write("JinmoSkin Market API failed to start.\n");
    }
    process.exitCode = 1;
  }
}

await main();
