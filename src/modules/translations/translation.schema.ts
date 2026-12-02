import { z } from 'zod';
import { prisma } from '../../shared/database/prisma.js';

/** Fetched at runtime from supported_languages table — no hardcoded list. */
export async function getContentLangs(): Promise<string[]> {
  try {
    const rows = await prisma.supportedLanguage.findMany({ where: { enabled: true }, select: { code: true } });
    const langs = rows.map((r) => r.code).filter((c) => !c.startsWith('en'));
    return langs.length > 0 ? langs : ['de', 'fr', 'it', 'es'];
  } catch {
    return ['de', 'fr', 'it', 'es'];
  }
}

/** Legacy: used by old callers that need a synchronous array.
 *  Kept as fallback; prefer getContentLangs() for new code. */
export const CONTENT_LANGS = ['de', 'fr', 'it', 'es', 'hi'] as const;
export type ContentLang = string;

export const upsertTranslationSchema = z.object({
  source: z.string().trim().min(1),
  lang: z.string().trim().min(1).max(20),
  text: z.string().trim().max(20000),
});
export type UpsertTranslationInput = z.infer<typeof upsertTranslationSchema>;
