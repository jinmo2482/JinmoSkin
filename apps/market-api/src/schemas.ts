import { Buffer } from "node:buffer";
import { MarketError, type RightsEvidence } from "@open-chatgpt-skin/market-core";
import { z } from "zod";

const boundedTrimmed = (minimum: number, maximum: number) =>
  z.string().trim().min(minimum).max(maximum);

const optionalHttpsUrl = z.string().url().max(2_048).refine((value) => {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password;
  } catch {
    return false;
  }
}, "must be an HTTPS URL without credentials");

const positiveQueryInteger = (fallback: number, maximum: number) => z.preprocess(
  (value) => value === undefined ? String(fallback) : value,
  z.string().regex(/^[1-9]\d*$/).transform(Number).refine(
    (value) => Number.isSafeInteger(value) && value <= maximum,
  ),
);

export const emptyObjectSchema = z.union([
  z.undefined(),
  z.object({}).strict(),
]);

export const publicListQuerySchema = z.object({
  page: positiveQueryInteger(1, 1_000_000),
  pageSize: positiveQueryInteger(24, 50),
}).strict();

export const slugParamsSchema = z.object({
  slug: z.string().min(1).max(80).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
}).strict();

export const adminIdParamsSchema = z.object({
  id: z.string().uuid(),
}).strict();

export const loginBodySchema = z.object({
  password: z.string().min(1).refine(
    (value) => Buffer.byteLength(value, "utf8") <= 1_024,
    "password is too large",
  ),
}).strict();

export const metadataBodySchema = z.object({
  displayName: boundedTrimmed(1, 120).optional(),
  description: z.union([boundedTrimmed(1, 4_000), z.null()]).optional(),
}).strict().refine((value) => Object.keys(value).length > 0, "at least one field is required");

const rightsEvidenceSchema = z.object({
  basis: z.enum(["original", "licensed", "public-domain"]),
  creator: boundedTrimmed(1, 200),
  sourceUrl: optionalHttpsUrl.optional(),
  licenseDocument: boundedTrimmed(1, 2_048).optional(),
  notes: boundedTrimmed(1, 4_000).optional(),
}).strict();

export const rightsBodySchema = z.object({
  rightsStatus: z.enum(["pending", "verified", "rejected"]),
  evidence: rightsEvidenceSchema.nullable().optional(),
  reviewerNote: z.union([boundedTrimmed(1, 2_000), z.null()]).optional(),
}).strict();

export type PublicListQuery = z.infer<typeof publicListQuerySchema>;
export type SlugParams = z.infer<typeof slugParamsSchema>;
export type AdminIdParams = z.infer<typeof adminIdParamsSchema>;
export type LoginBody = z.infer<typeof loginBodySchema>;
export type MetadataBody = z.infer<typeof metadataBodySchema>;
export type RightsBody = z.infer<typeof rightsBodySchema>;

export function parseInput<TSchema extends z.ZodTypeAny>(
  schema: TSchema,
  value: unknown,
  validationCode: string,
): z.output<TSchema> {
  const result = schema.safeParse(value);
  if (!result.success) {
    throw new MarketError(
      "REQUEST_VALIDATION_FAILED",
      "request validation failed",
      400,
      validationCode,
    );
  }
  return result.data;
}

export function asRightsEvidence(
  value: Exclude<RightsBody["evidence"], null | undefined>,
): RightsEvidence {
  return {
    basis: value.basis,
    creator: value.creator,
    ...(value.sourceUrl === undefined ? {} : { sourceUrl: value.sourceUrl }),
    ...(value.licenseDocument === undefined ? {} : { licenseDocument: value.licenseDocument }),
    ...(value.notes === undefined ? {} : { notes: value.notes }),
  };
}
