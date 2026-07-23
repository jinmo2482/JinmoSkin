import {
  createHash,
  createHmac,
  randomBytes,
  scrypt,
  timingSafeEqual,
} from "node:crypto";
import type { AdminSessionRecord } from "./database.js";
import { MarketDatabase } from "./database.js";
import { MarketError } from "./errors.js";

const SCRYPT_N = 32_768;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const SCRYPT_KEY_BYTES = 32;
const SCRYPT_MAX_MEMORY = 64 * 1024 * 1024;
const PASSWORD_HASH_PATTERN = /^scrypt\$v=1\$N=(\d+),r=(\d+),p=(\d+)\$([A-Za-z0-9_-]+)\$([A-Za-z0-9_-]+)$/;

interface ParsedPasswordHash {
  readonly n: number;
  readonly r: number;
  readonly p: number;
  readonly salt: Buffer;
  readonly expected: Buffer;
}

export interface AdminSessionManagerOptions {
  readonly passwordHash: string;
  readonly sessionSecret: string;
  readonly sessionTtlMs?: number;
  readonly now?: () => Date;
}

export interface CreatedAdminSession {
  readonly token: string;
  readonly csrfToken: string;
  readonly expiresAt: string;
}

export interface AuthenticatedAdminSession {
  readonly record: AdminSessionRecord;
  readonly csrfToken: string;
}

function deriveScrypt(
  password: string,
  salt: Buffer,
  length: number,
  options: { readonly N: number; readonly r: number; readonly p: number },
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, length, { ...options, maxmem: SCRYPT_MAX_MEMORY }, (error, key) => {
      if (error) reject(error);
      else resolve(key as Buffer);
    });
  });
}

function parsePasswordHash(encoded: string): ParsedPasswordHash {
  const match = PASSWORD_HASH_PATTERN.exec(encoded);
  if (!match) throw new MarketError("ADMIN_PASSWORD_HASH_INVALID", "administrator password hash is invalid", 500);
  const n = Number(match[1]);
  const r = Number(match[2]);
  const p = Number(match[3]);
  const saltValue = match[4];
  const expectedValue = match[5];
  if (!saltValue || !expectedValue) {
    throw new MarketError("ADMIN_PASSWORD_HASH_INVALID", "administrator password hash is invalid", 500);
  }
  const salt = Buffer.from(saltValue, "base64url");
  const expected = Buffer.from(expectedValue, "base64url");
  if (!Number.isSafeInteger(n) || n < 16_384 || n > 131_072 || (n & (n - 1)) !== 0 ||
    r !== SCRYPT_R || !Number.isSafeInteger(p) || p < 1 || p > 4 ||
    salt.length < 16 || salt.length > 64 || expected.length !== SCRYPT_KEY_BYTES) {
    throw new MarketError("ADMIN_PASSWORD_HASH_INVALID", "administrator password hash parameters are invalid", 500);
  }
  return { n, r, p, salt, expected };
}

function secretKey(secret: string): Buffer {
  if (Buffer.byteLength(secret, "utf8") < 32) {
    throw new MarketError("SESSION_SECRET_INVALID", "session secret must contain at least 32 bytes", 500);
  }
  return createHash("sha256").update(secret, "utf8").digest();
}

function hmacHex(key: Buffer, context: string, value: string): string {
  return createHmac("sha256", key).update(context).update("\0").update(value).digest("hex");
}

function deriveCsrfToken(key: Buffer, sessionToken: string): string {
  return createHmac("sha256", key)
    .update("csrf-token\0")
    .update(sessionToken)
    .digest("base64url");
}

function equalHex(left: string, right: string): boolean {
  const leftBytes = Buffer.from(left, "hex");
  const rightBytes = Buffer.from(right, "hex");
  return leftBytes.length === rightBytes.length && timingSafeEqual(leftBytes, rightBytes);
}

export async function hashAdminPassword(password: string): Promise<string> {
  if (password.length < 12 || Buffer.byteLength(password, "utf8") > 1_024) {
    throw new MarketError(
      "ADMIN_PASSWORD_INVALID",
      "administrator password must be between 12 and 1024 UTF-8 bytes",
    );
  }
  const salt = randomBytes(16);
  const derived = await deriveScrypt(password, salt, SCRYPT_KEY_BYTES, {
    N: SCRYPT_N,
    r: SCRYPT_R,
    p: SCRYPT_P,
  });
  return `scrypt$v=1$N=${SCRYPT_N},r=${SCRYPT_R},p=${SCRYPT_P}` +
    `$${salt.toString("base64url")}$${derived.toString("base64url")}`;
}

export async function verifyAdminPassword(password: string, encoded: string): Promise<boolean> {
  const parsed = parsePasswordHash(encoded);
  const actual = await deriveScrypt(password, parsed.salt, parsed.expected.length, {
    N: parsed.n,
    r: parsed.r,
    p: parsed.p,
  });
  return timingSafeEqual(actual, parsed.expected);
}

export class AdminSessionManager {
  readonly #database: MarketDatabase;
  readonly #passwordHash: string;
  readonly #key: Buffer;
  readonly #sessionTtlMs: number;
  readonly #now: () => Date;

  constructor(database: MarketDatabase, options: AdminSessionManagerOptions) {
    this.#database = database;
    parsePasswordHash(options.passwordHash);
    this.#passwordHash = options.passwordHash;
    this.#key = secretKey(options.sessionSecret);
    this.#sessionTtlMs = options.sessionTtlMs ?? 12 * 60 * 60 * 1_000;
    if (!Number.isSafeInteger(this.#sessionTtlMs) || this.#sessionTtlMs < 60_000 ||
      this.#sessionTtlMs > 7 * 24 * 60 * 60 * 1_000) {
      throw new MarketError("SESSION_TTL_INVALID", "session lifetime is invalid", 500);
    }
    this.#now = options.now ?? (() => new Date());
  }

  async login(password: string): Promise<CreatedAdminSession | null> {
    const verified = await verifyAdminPassword(password, this.#passwordHash);
    if (!verified) return null;
    const token = randomBytes(32).toString("base64url");
    const csrfToken = deriveCsrfToken(this.#key, token);
    const now = this.#now();
    const createdAt = now.toISOString();
    const expiresAt = new Date(now.getTime() + this.#sessionTtlMs).toISOString();
    this.#database.createSession({
      sessionHash: hmacHex(this.#key, "session-record", token),
      csrfHash: hmacHex(this.#key, "csrf-record", csrfToken),
      createdAt,
      expiresAt,
      lastSeenAt: createdAt,
    });
    return { token, csrfToken, expiresAt };
  }

  authenticate(token: string | undefined): AuthenticatedAdminSession | null {
    if (!token || token.length < 32 || token.length > 256) return null;
    const sessionHash = hmacHex(this.#key, "session-record", token);
    const record = this.#database.getSession(sessionHash);
    if (!record) return null;
    const now = this.#now();
    if (record.expiresAt <= now.toISOString()) {
      this.#database.deleteSession(sessionHash);
      return null;
    }
    const csrfToken = deriveCsrfToken(this.#key, token);
    const csrfHash = hmacHex(this.#key, "csrf-record", csrfToken);
    if (!equalHex(record.csrfHash, csrfHash)) {
      this.#database.deleteSession(sessionHash);
      return null;
    }
    if (now.getTime() - Date.parse(record.lastSeenAt) >= 60_000) {
      this.#database.touchSession(sessionHash, now.toISOString());
    }
    return { record, csrfToken };
  }

  assertCsrf(session: AuthenticatedAdminSession, supplied: string | undefined): void {
    if (!supplied || supplied.length > 256) {
      throw new MarketError("CSRF_INVALID", "CSRF validation failed", 403);
    }
    const actual = hmacHex(this.#key, "csrf-record", supplied);
    if (!equalHex(session.record.csrfHash, actual)) {
      throw new MarketError("CSRF_INVALID", "CSRF validation failed", 403);
    }
  }

  logout(token: string | undefined): void {
    if (!token) return;
    this.#database.deleteSession(hmacHex(this.#key, "session-record", token));
  }

  cleanupExpired(): number {
    return this.#database.cleanupExpiredSessions(this.#now().toISOString());
  }
}
