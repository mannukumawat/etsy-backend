import { PrismaClient } from '@prisma/client';
const prisma = new PrismaClient();

async function main() {
  const page = await (prisma as any).pageDoc.findUnique({ where: { key: 'returns' } });
  if (!page) { console.log('returns page not found'); return; }

  const newBody = 'Your satisfaction is our priority. Once we receive your returned item, your approved refund will be promptly processed to your original payment method. We appreciate your trust and shopping with us.';

  function patchRefundsSection(jsonStr: string | null): string | null {
    if (!jsonStr) return jsonStr;
    const content = JSON.parse(jsonStr);
    const sections: any[] = content.sections ?? [];
    console.log('Sections found:', sections.map((s: any) => s.heading?.en ?? s.heading));
    let found = false;
    for (const section of sections) {
      const headingEn: string = typeof section.heading === 'string' ? section.heading : (section.heading?.en ?? '');
      if (headingEn.toLowerCase().includes('refund')) {
        if (typeof section.body === 'string') section.body = newBody;
        else if (section.body?.en !== undefined) section.body.en = newBody;
        found = true;
        console.log('  → Updated Refunds section');
      }
    }
    if (!found) console.log('  Refunds section NOT found in this JSON');
    return JSON.stringify(content);
  }

  console.log('\n--- draftJson ---');
  const newDraft = patchRefundsSection(page.draftJson);
  console.log('\n--- publishedJson ---');
  const newPublished = patchRefundsSection(page.publishedJson);

  await (prisma as any).pageDoc.update({
    where: { key: 'returns' },
    data: {
      draftJson: newDraft,
      ...(newPublished ? { publishedJson: newPublished } : {}),
    },
  });
  console.log('\nDone.');
}

main().catch(console.error).finally(() => prisma.$disconnect());
