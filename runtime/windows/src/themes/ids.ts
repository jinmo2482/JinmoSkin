import { z } from "zod";

export const RUNTIME_BUILTIN_THEME_IDS = [
  "future-idol-cyan",
  "glacier-aurora",
  "jinmo-midnight",
  "mountain-mist",
  "rose-carpet-star",
] as const;

export const RuntimeBuiltinThemeIdSchema = z.enum(RUNTIME_BUILTIN_THEME_IDS);
export type RuntimeBuiltinThemeId = z.infer<typeof RuntimeBuiltinThemeIdSchema>;
