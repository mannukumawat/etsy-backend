/**
 * Fix variant labels: replace " Inc " and " Inc" (inch abbreviation) with `"`
 * Example: "4 Pec 18 Inc Pillow" → "4 Pec 18" Pillow"
 */
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

function fixInc(label: string | null): string | null {
  if (!label) return label;
  // "18 Inc " → `18" ` and "18 Inc" at end → `18"`
  return label.replace(/(\d+)\s+[Ii]nc\b/g, '$1"');
}

async function main() {
  // Fix ProductOptionValue labels (e.g. "18 Inc Pillow" → `18" Pillow`)
  const values = await prisma.productOptionValue.findMany({
    where: {
      OR: [
        { labelEn: { contains: 'Inc' } },
        { labelHi: { contains: 'Inc' } },
      ],
    },
    select: { id: true, labelEn: true, labelHi: true },
  });

  console.log(`Found ${values.length} option values to fix`);

  let updated = 0;
  for (const v of values) {
    const newEn = fixInc(v.labelEn);
    const newHi = fixInc(v.labelHi ?? null);
    if (newEn !== v.labelEn || newHi !== (v.labelHi ?? null)) {
      console.log(`  "${v.labelEn}" → "${newEn}"`);
      await prisma.productOptionValue.update({
        where: { id: v.id },
        data: { labelEn: newEn ?? v.labelEn, ...(newHi !== null ? { labelHi: newHi } : {}) },
      });
      updated++;
    }
  }

  console.log(`\nDone. Updated ${updated} option values.`);
}

main().catch(console.error).finally(() => prisma.$disconnect());
