export class MarketError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly statusCode: number = 400,
    public readonly validationCode?: string,
  ) {
    super(message);
    this.name = "MarketError";
  }
}

export function isSqliteConstraintError(error: unknown): boolean {
  return error instanceof Error && /constraint|unique/i.test(error.message);
}
