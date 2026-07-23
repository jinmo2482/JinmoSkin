import { isAbsolute, resolve } from "node:path";

export type MarketEnvironment = "development" | "test" | "production";
export type MarketTrustProxy = boolean | number | string | readonly string[];
export type MarketLogLevel = "fatal" | "error" | "warn" | "info" | "debug" | "trace" | "silent";

export interface MarketApiConfig {
  readonly environment: MarketEnvironment;
  readonly host: string;
  readonly port: number;
  readonly trustProxy: MarketTrustProxy;
  readonly publicOrigin: string;
  readonly databasePath: string;
  readonly storagePath: string;
  readonly commercialAssetsPath: string;
  readonly adminPasswordHash: string;
  readonly sessionSecret: string;
  readonly sessionTtlMs: number;
  readonly sessionCleanupIntervalMs: number;
  readonly secureCookies: boolean;
  readonly useXAccelRedirect: boolean;
  readonly databaseBusyTimeoutMs: number;
  readonly logLevel: MarketLogLevel;
  readonly version: string;
}

export class MarketConfigError extends Error {
  constructor(public readonly key: string, message: string) {
    super(`${key}: ${message}`);
    this.name = "MarketConfigError";
  }
}

const ENVIRONMENTS = new Set<MarketEnvironment>(["development", "test", "production"]);
const LOG_LEVELS = new Set<MarketLogLevel>([
  "fatal",
  "error",
  "warn",
  "info",
  "debug",
  "trace",
  "silent",
]);

function optionalText(
  env: NodeJS.ProcessEnv,
  key: string,
  fallback: string,
  maximumBytes: number = 4_096,
): string {
  const raw = env[key];
  if (raw === undefined) return fallback;
  const value = raw.trim();
  if (!value || value.includes("\0") || Buffer.byteLength(value, "utf8") > maximumBytes) {
    throw new MarketConfigError(key, "must be a non-empty bounded string");
  }
  return value;
}

function requiredText(
  env: NodeJS.ProcessEnv,
  key: string,
  maximumBytes: number = 4_096,
): string {
  const raw = env[key];
  if (raw === undefined) throw new MarketConfigError(key, "is required");
  const value = raw.trim();
  if (!value || value.includes("\0") || Buffer.byteLength(value, "utf8") > maximumBytes) {
    throw new MarketConfigError(key, "must be a non-empty bounded string");
  }
  return value;
}

function integerValue(
  env: NodeJS.ProcessEnv,
  key: string,
  fallback: number,
  minimum: number,
  maximum: number,
): number {
  const raw = env[key];
  if (raw === undefined) return fallback;
  if (!/^(?:0|[1-9]\d*)$/.test(raw)) {
    throw new MarketConfigError(key, "must be a base-10 integer");
  }
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < minimum || value > maximum) {
    throw new MarketConfigError(key, `must be between ${minimum} and ${maximum}`);
  }
  return value;
}

function booleanValue(env: NodeJS.ProcessEnv, key: string, fallback: boolean): boolean {
  const raw = env[key];
  if (raw === undefined) return fallback;
  if (raw === "true") return true;
  if (raw === "false") return false;
  throw new MarketConfigError(key, "must be exactly true or false");
}

function absolutePath(cwd: string, value: string): string {
  return isAbsolute(value) ? resolve(value) : resolve(cwd, value);
}

function databasePath(cwd: string, value: string): string {
  return value === ":memory:" ? value : absolutePath(cwd, value);
}

function parseOrigin(
  value: string,
  environment: MarketEnvironment,
  loopbackStaging: boolean,
): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new MarketConfigError("JINMOSKIN_PUBLIC_ORIGIN", "must be an absolute HTTP(S) origin");
  }
  if ((url.protocol !== "http:" && url.protocol !== "https:") ||
    url.username || url.password || url.pathname !== "/" || url.search || url.hash) {
    throw new MarketConfigError("JINMOSKIN_PUBLIC_ORIGIN", "must contain only an HTTP(S) origin");
  }
  if (loopbackStaging) {
    const match = /^http:\/\/127\.0\.0\.1:([1-9]\d{0,4})\/?$/.exec(value);
    const port = match ? Number(match[1]) : 0;
    if (!match || port < 1_024 || port > 65_535) {
      throw new MarketConfigError(
        "JINMOSKIN_PUBLIC_ORIGIN",
        "must be exactly http://127.0.0.1:<port> with a port between 1024 and 65535 in loopback staging",
      );
    }
    return url.origin;
  }
  if (environment === "production" && url.protocol !== "https:") {
    throw new MarketConfigError("JINMOSKIN_PUBLIC_ORIGIN", "must use HTTPS in production");
  }
  return url.origin;
}

function parseEnvironment(env: NodeJS.ProcessEnv): MarketEnvironment {
  const value = optionalText(env, "NODE_ENV", "development", 32);
  if (!ENVIRONMENTS.has(value as MarketEnvironment)) {
    throw new MarketConfigError("NODE_ENV", "must be development, test, or production");
  }
  return value as MarketEnvironment;
}

function parseLoopbackStaging(
  env: NodeJS.ProcessEnv,
  environment: MarketEnvironment,
): boolean {
  const enabled = booleanValue(env, "JINMOSKIN_LOOPBACK_STAGING", false);
  if (enabled && environment !== "production") {
    throw new MarketConfigError(
      "JINMOSKIN_LOOPBACK_STAGING",
      "may be enabled only when NODE_ENV is production",
    );
  }
  return enabled;
}

function parseTrustProxy(env: NodeJS.ProcessEnv): MarketTrustProxy {
  const raw = env.JINMOSKIN_TRUST_PROXY;
  if (raw === undefined || raw === "false") return false;
  if (raw === "1") return 1;
  if (raw === "127.0.0.1") return raw;
  throw new MarketConfigError(
    "JINMOSKIN_TRUST_PROXY",
    "must be false, the single safe hop 1, or the explicit 127.0.0.1 proxy",
  );
}

function parseLogLevel(env: NodeJS.ProcessEnv, environment: MarketEnvironment): MarketLogLevel {
  const value = optionalText(
    env,
    "JINMOSKIN_LOG_LEVEL",
    environment === "test" ? "silent" : "info",
    16,
  );
  if (!LOG_LEVELS.has(value as MarketLogLevel)) {
    throw new MarketConfigError("JINMOSKIN_LOG_LEVEL", "is not a supported structured log level");
  }
  return value as MarketLogLevel;
}

export function loadConfig(
  env: NodeJS.ProcessEnv = process.env,
  cwd: string = process.cwd(),
): MarketApiConfig {
  const environment = parseEnvironment(env);
  const loopbackStaging = parseLoopbackStaging(env, environment);
  const defaultOrigin = "http://127.0.0.1:5173";
  const originValue = environment === "production"
    ? requiredText(env, "JINMOSKIN_PUBLIC_ORIGIN", 2_048)
    : optionalText(env, "JINMOSKIN_PUBLIC_ORIGIN", defaultOrigin, 2_048);
  const sessionSecret = requiredText(env, "JINMOSKIN_SESSION_SECRET", 4_096);
  if (Buffer.byteLength(sessionSecret, "utf8") < 32) {
    throw new MarketConfigError("JINMOSKIN_SESSION_SECRET", "must contain at least 32 UTF-8 bytes");
  }

  const databaseValue = optionalText(
    env,
    "JINMOSKIN_DATABASE_PATH",
    "data/jinmoskin.sqlite",
  );
  if (environment === "production" && databaseValue === ":memory:") {
    throw new MarketConfigError(
      "JINMOSKIN_DATABASE_PATH",
      "must be a persistent filesystem path in production",
    );
  }
  const storageValue = optionalText(env, "JINMOSKIN_STORAGE_PATH", "storage");
  const commercialAssetsValue = optionalText(
    env,
    "JINMOSKIN_COMMERCIAL_ASSETS_PATH",
    "config/commercial-assets.json",
  );
  if (loopbackStaging) {
    const stagingPaths = new Map([
      ["JINMOSKIN_DATABASE_PATH", [databaseValue, "/var/lib/jinmoskin/data/jinmoskin.sqlite"]],
      ["JINMOSKIN_STORAGE_PATH", [storageValue, "/var/lib/jinmoskin/storage"]],
      [
        "JINMOSKIN_COMMERCIAL_ASSETS_PATH",
        [commercialAssetsValue, "/opt/jinmoskin/current/config/commercial-assets.json"],
      ],
    ] as const);
    for (const [key, [actual, expected]] of stagingPaths) {
      if (actual !== expected) {
        throw new MarketConfigError(key, `must be exactly ${expected} in loopback staging`);
      }
    }
  }
  const host = optionalText(env, "JINMOSKIN_API_HOST", "127.0.0.1", 255);
  if (host !== "127.0.0.1") {
    throw new MarketConfigError(
      "JINMOSKIN_API_HOST",
      "must be exactly 127.0.0.1; expose the service only through the local reverse proxy",
    );
  }
  const secureCookies = booleanValue(
    env,
    "JINMOSKIN_SECURE_COOKIES",
    environment === "production",
  );
  if (environment === "production" && !loopbackStaging && !secureCookies) {
    throw new MarketConfigError(
      "JINMOSKIN_SECURE_COOKIES",
      "must be true in production",
    );
  }
  if (loopbackStaging && secureCookies) {
    throw new MarketConfigError(
      "JINMOSKIN_SECURE_COOKIES",
      "must be false in loopback staging",
    );
  }

  const trustProxy = parseTrustProxy(env);
  if (loopbackStaging && trustProxy !== "127.0.0.1") {
    throw new MarketConfigError(
      "JINMOSKIN_TRUST_PROXY",
      "must be exactly 127.0.0.1 in loopback staging",
    );
  }

  const useXAccelRedirect = booleanValue(
    env,
    "JINMOSKIN_X_ACCEL_REDIRECT",
    environment === "production",
  );
  if (loopbackStaging && !useXAccelRedirect) {
    throw new MarketConfigError(
      "JINMOSKIN_X_ACCEL_REDIRECT",
      "must be true in loopback staging",
    );
  }
  const port = integerValue(env, "JINMOSKIN_API_PORT", 3_000, 1, 65_535);
  if (loopbackStaging && port !== 3_000) {
    throw new MarketConfigError(
      "JINMOSKIN_API_PORT",
      "must be exactly 3000 in loopback staging",
    );
  }

  return {
    environment,
    host,
    port,
    trustProxy,
    publicOrigin: parseOrigin(originValue, environment, loopbackStaging),
    databasePath: databasePath(cwd, databaseValue),
    storagePath: absolutePath(cwd, storageValue),
    commercialAssetsPath: absolutePath(cwd, commercialAssetsValue),
    adminPasswordHash: requiredText(env, "JINMOSKIN_ADMIN_PASSWORD_HASH", 4_096),
    sessionSecret,
    sessionTtlMs: integerValue(
      env,
      "JINMOSKIN_SESSION_TTL_SECONDS",
      12 * 60 * 60,
      60,
      7 * 24 * 60 * 60,
    ) * 1_000,
    sessionCleanupIntervalMs: integerValue(
      env,
      "JINMOSKIN_SESSION_CLEANUP_SECONDS",
      5 * 60,
      30,
      60 * 60,
    ) * 1_000,
    secureCookies,
    useXAccelRedirect,
    databaseBusyTimeoutMs: integerValue(
      env,
      "JINMOSKIN_DATABASE_BUSY_TIMEOUT_MS",
      5_000,
      1,
      60_000,
    ),
    logLevel: parseLogLevel(env, environment),
    version: "0.1.0",
  };
}
