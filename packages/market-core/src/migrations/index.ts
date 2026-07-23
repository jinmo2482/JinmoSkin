import { INITIAL_MARKET_MIGRATION } from "./001-initial.js";
import { FILE_OPERATIONS_MIGRATION } from "./002-file-operations.js";

export interface MarketMigration {
  readonly version: number;
  readonly name: string;
  readonly sql: string;
}

export const MARKET_MIGRATIONS: readonly MarketMigration[] = [
  INITIAL_MARKET_MIGRATION,
  FILE_OPERATIONS_MIGRATION,
];
