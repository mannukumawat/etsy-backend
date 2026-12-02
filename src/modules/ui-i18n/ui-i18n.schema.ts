import { z } from 'zod';

/** Any string lang code is accepted; validation is done at the route level via DB lookup. */
export type SupportedUiLang = string;
export const isSupportedUiLang = (v: unknown): v is SupportedUiLang => typeof v === 'string' && v.length > 0;

export const replaceOverridesSchema = z.object({
  overrides: z.record(z.unknown()),
});

export const setOverrideSchema = z.object({
  key: z.string().trim().min(1),
  value: z.string(),
});
