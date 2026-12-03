import { PrismaClient } from '@prisma/client';
import { readFileSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';
import { config } from 'dotenv';

config({ path: resolve(dirname(fileURLToPath(import.meta.url)), '.env') });

const prisma = new PrismaClient();

try {
  // Get enabled region codes
  const regions = await prisma.supportedRegion.findMany({ where: { enabled: true }, select: { code: true } });
  const allowed = new Set(regions.map(r => r.code));
  console.log('Allowed region codes:', [...allowed].join(', '));

  // Fix shipping zones: remove countries not in allowed set
  const zones = await prisma.shippingZone.findMany({ select: { id: true, countries: true, nameEn: true } });
  for (const zone of zones) {
    const current = JSON.parse(zone.countries);
    const filtered = current.filter(c => allowed.has(c));
    const removed = current.filter(c => !allowed.has(c));
    if (removed.length > 0) {
      await prisma.shippingZone.update({ where: { id: zone.id }, data: { countries: JSON.stringify(filtered) } });
      console.log(`Zone "${zone.nameEn}": removed [${removed.join(', ')}], kept [${filtered.join(', ')}]`);
    } else {
      console.log(`Zone "${zone.nameEn}": OK (no changes)`);
    }
  }

  // Fix tax rules: delete rules for countries not in allowed set
  const rules = await prisma.taxRule.findMany({ select: { id: true, country: true } });
  const badRules = rules.filter(r => !allowed.has(r.country));
  if (badRules.length > 0) {
    await prisma.taxRule.deleteMany({ where: { id: { in: badRules.map(r => r.id) } } });
    console.log(`Tax rules deleted for: ${badRules.map(r => r.country).join(', ')}`);
  } else {
    console.log('Tax rules: OK (no changes)');
  }

  console.log('\nSUCCESS: cleanup done');
} catch (e) {
  console.error('ERROR:', e.message);
} finally {
  await prisma.$disconnect();
}
