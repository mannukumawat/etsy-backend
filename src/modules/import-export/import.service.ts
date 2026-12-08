import { matchValueLabel, validateProductAttributes } from '../attributes/attribute.rules.js';
import { loadRuleDefsWithLabels } from '../attributes/attribute.service.js';
import * as XLSX from 'xlsx';
import { prisma } from '../../shared/database/prisma.js';
import { badRequest } from '../../shared/errors/http-error.js';
import { randomHexId } from '../../shared/utils/ids.js';
import { defaultPolicyName } from '../return-policies/return-policy.service.js';
import { nearestReturnWindow } from '../return-policies/return-policy.rules.js';
import { buildProductSearchText } from '../products/product-search.js';
import { productInputSchema } from '../products/product.schema.js';
import {
  cellString,
  inrRupeesToUsdMinor,
  normalizeProductName,
  parseNumberCell,
  parseStockCell,
  productGroupKey,
  slugify,
  type ImportRowError,
} from './import-format.js';

export interface ImportResult {
  imported: number;
  /** Re-imports that updated the existing product instead of creating a duplicate. */
  updated: number;
  /** Product groups skipped because of validation errors (see `errors`). */
  skipped: number;
  categories: number;
  variants: number;
  errors: ImportRowError[];
}

interface ParsedRow {
  /** 1-based Excel row number (row 1 is the header). */
  excelRow: number;
  name: string;
  category: string;
  description: string;
  mrpInr: number;
  saleInr: number | null;
  stock: number | null;
  sizeLabel: string;
  sizePriceInr: number | null;
  // Extra fields (all optional — ignored when blank)
  navLink: string;
  tags: string;
  status: string;
  seoTitle: string;
  seoDescription: string;
  materials: string;
  care: string;
  isFeatured: boolean;
  isBestseller: boolean;
  isNew: boolean;
  returnsAllowed: boolean | null;
  exchangeAllowed: boolean | null;
  returnDays: number | null;
  /** `attr_<key>` cells (attribute key -> raw comma-separated labels); blank cells are left out. */
  attrCells: Record<string, string>;
}

const DEFAULT_STOCK = 10;

/**
 * Bulk-imports the products in an uploaded Excel workbook (first sheet; rows sharing a
 * product_name — case-insensitive, trimmed — become one product with one size
 * option/variant per row). Categories are created on demand.
 *
 * Currency: the file speaks INR; the database stores USD minor units. Every price is
 * converted at the store's configured INR rate (1 USD = rate INR) — a ₹15,739 MRP
 * becomes $157.39 at rate 100, never $15,739.
 *
 * Validation: every row is validated (blank name, bad MRP/stock, sale ≥ MRP all produce
 * per-row errors instead of silent coercion); every product is validated with
 * productInputSchema. New products are always created as `draft` — an import has no
 * images or short description, so it can never pass the activation rules. Re-importing
 * the same product_name/slug UPDATES the existing product (same id, options/variants
 * rebuilt); it never creates a duplicate.
 *
 * Atomicity: all writes run in one transaction — a failure anywhere rolls the whole
 * import back. Per-row errors only skip that product; the rest still import.
 */
export async function importProductsFromWorkbook(fileBuffer: Buffer): Promise<ImportResult> {
  let wb: XLSX.WorkBook;
  try {
    wb = XLSX.read(fileBuffer, { type: 'buffer' });
  } catch {
    throw badRequest('Could not parse Excel file.');
  }

  const sheetName = wb.SheetNames[0];
  const rawRows: Record<string, unknown>[] = XLSX.utils.sheet_to_json(wb.Sheets[sheetName]);

  if (rawRows.length === 0) throw badRequest('Excel sheet is empty.');

  // The INR rate is the single source of truth for every price in the file. Without a
  // configured rate there is no safe conversion, so refuse the import outright.
  const inrConfig = await prisma.currencyConfig.findFirst({ where: { code: 'INR' } });
  const inrRate = inrConfig?.rate;
  if (!inrRate || !Number.isFinite(inrRate) || inrRate <= 0) {
    throw badRequest('INR currency rate is not configured. Set the INR rate in Settings → Currencies before importing.');
  }

  const errors: ImportRowError[] = [];
  // Groups poisoned by any bad row: the whole product is skipped (with its row
  // errors reported), never partially imported from the surviving rows.
  const poisonedKeys = new Set<string>();

  // --- Phase 1: validate every row's cells (row numbers included in every error). ---
  const parsed: ParsedRow[] = [];
  for (let i = 0; i < rawRows.length; i++) {
    const row = rawRows[i];
    const excelRow = i + 2; // header is row 1
    const name = normalizeProductName(cellString(row, 'product_name'));
    if (!name) {
      errors.push({ row: excelRow, field: 'product_name', message: 'Product name is required.' });
      continue;
    }
    const poison = (field: string, message: string) => {
      errors.push({ row: excelRow, field, message });
      poisonedKeys.add(productGroupKey(name));
    };
    const category = cellString(row, 'category');
    const mrpParsed = parseNumberCell(row['mrp_inr']);
    if ('error' in mrpParsed) {
      poison('mrp_inr', `MRP ${mrpParsed.error}`);
      continue;
    }
    if (mrpParsed.value === null || mrpParsed.value <= 0) {
      poison('mrp_inr', 'MRP must be a number above zero.');
      continue;
    }
    const saleParsed = parseNumberCell(row['sale_inr']);
    if ('error' in saleParsed) {
      poison('sale_inr', `Sale price ${saleParsed.error}`);
      continue;
    }
    if (saleParsed.value !== null && saleParsed.value < 0) {
      poison('sale_inr', 'Sale price cannot be negative.');
      continue;
    }
    const stockParsed = parseStockCell(row['stock']);
    if ('error' in stockParsed) {
      poison('stock', stockParsed.error);
      continue;
    }
    const sizePriceParsed = parseNumberCell(row['size_price_inr']);
    if ('error' in sizePriceParsed) {
      poison('size_price_inr', `Size price ${sizePriceParsed.error}`);
      continue;
    }
    if (sizePriceParsed.value !== null && sizePriceParsed.value < 0) {
      poison('size_price_inr', 'Size price cannot be negative.');
      continue;
    }
    const returnDaysRaw = parseNumberCell(row['return_days']);
    const returnDays = 'error' in returnDaysRaw ? null : returnDaysRaw.value !== null ? Math.round(returnDaysRaw.value) : null;
    const yesNo = (key: string): boolean | null => {
      const v = cellString(row, key).toLowerCase();
      if (v === 'yes' || v === 'true' || v === '1') return true;
      if (v === 'no' || v === 'false' || v === '0') return false;
      return null;
    };
    parsed.push({
      excelRow,
      name,
      category,
      description: cellString(row, 'description'),
      mrpInr: mrpParsed.value,
      saleInr: saleParsed.value,
      stock: stockParsed.value,
      sizeLabel: cellString(row, 'size_label'),
      sizePriceInr: sizePriceParsed.value,
      navLink: cellString(row, 'nav_link'),
      tags: cellString(row, 'tags'),
      status: cellString(row, 'status'),
      seoTitle: cellString(row, 'seo_title'),
      seoDescription: cellString(row, 'seo_description'),
      materials: cellString(row, 'materials'),
      care: cellString(row, 'care'),
      isFeatured: yesNo('is_featured') ?? false,
      isBestseller: yesNo('is_bestseller') ?? false,
      isNew: yesNo('is_new') ?? false,
      returnsAllowed: yesNo('returns_allowed'),
      exchangeAllowed: yesNo('exchange_allowed'),
      returnDays,
      attrCells: Object.fromEntries(
        Object.keys(row)
          .filter((k) => k.toLowerCase().startsWith('attr_'))
          .map((k) => [k.slice(5).trim().toLowerCase(), cellString(row, k)] as const)
          .filter(([, v]) => v !== ''),
      ),
    });
  }

  // --- Phase 2: group rows into products (case-insensitive name). ---
  const grouped = new Map<string, ParsedRow[]>();
  for (const r of parsed) {
    const key = productGroupKey(r.name);
    if (!grouped.has(key)) grouped.set(key, []);
    grouped.get(key)!.push(r);
  }

  const [existingCategories, existingProducts, existingNavLinks, existingPolicies] = await Promise.all([
    prisma.category.findMany({ select: { id: true, slug: true, nameEn: true, isActive: true, parentId: true } }),
    prisma.product.findMany({ select: { id: true, slug: true, status: true } }),
    prisma.navLink.findMany({ select: { id: true, labelEn: true } }),
    prisma.returnPolicy.findMany({ select: { id: true, returnsAccepted: true, exchangesAccepted: true, windowDays: true, isDefault: true } }),
  ]);
  // Return policy cells (returns_allowed / exchange_allowed / return_days) pick or create a matching policy.
  const policyList = [...existingPolicies];
  const newPolicyRows: Array<{ id: string; name: string; returnsAccepted: boolean; exchangesAccepted: boolean; windowDays: number }> = [];
  const policyIdFor = (returns: boolean | null, exchange: boolean | null, days: number | null): string => {
    const base = policyList.find((p) => p.isDefault) ?? { returnsAccepted: true, exchangesAccepted: true, windowDays: 30 };
    const r = returns ?? base.returnsAccepted;
    const e = exchange ?? base.exchangesAccepted;
    const d = days === null ? base.windowDays : nearestReturnWindow(days);
    const found = policyList.find((p) => p.returnsAccepted === r && p.exchangesAccepted === e && p.windowDays === d);
    if (found) return found.id;
    const row = { id: randomHexId(12), name: defaultPolicyName({ returnsAccepted: r, exchangesAccepted: e, windowDays: d }), returnsAccepted: r, exchangesAccepted: e, windowDays: d };
    newPolicyRows.push(row);
    policyList.push({ ...row, isDefault: false });
    return row.id;
  };
  const navLinkIdByLabel = new Map(existingNavLinks.map((n) => [n.labelEn.toLowerCase(), n.id]));
  const categoryBySlug = new Map(existingCategories.map((c) => [c.slug, c]));
  const productBySlug = new Map(existingProducts.map((p) => [p.slug, p]));
  const plannedSlugs = new Set<string>();
  let displayOrder = await prisma.product.count();

  // Planned writes, built only for groups that pass every check.
  const newCategoryRows: Array<{ id: string; slug: string; nameEn: string; displayOrder: number; parentId: string | null }> = [];
  let categoryOrder = existingCategories.length;
  const productCreates: Record<string, unknown>[] = [];
  const productUpdates: Array<{ id: string; data: Record<string, unknown> }> = [];
  // Attribute columns (`attr_<key>`): loaded only when the file has any, matched by label (case-insensitive).
  const attributeDefs = parsed.some((r) => Object.keys(r.attrCells).length) ? await loadRuleDefsWithLabels() : [];
  const categoryParent = new Map(existingCategories.map((c) => [c.id, c.parentId] as const));
  const attributeWrites: Array<{ productId: string; map: Record<string, string[]> }> = [];
  const optionRows: Record<string, unknown>[] = [];
  const optionValueRows: Record<string, unknown>[] = [];
  const variantRows: Record<string, unknown>[] = [];
  let imported = 0;
  let updated = 0;
  let skipped = 0;
  let variantCount = 0;

  for (const [key, productRows] of grouped) {
    const firstRow = productRows[0];
    // Any row of this product failed validation → skip the whole product. The
    // row errors are already in `errors`; nothing more to explain.
    if (poisonedKeys.has(key)) {
      skipped++;
      continue;
    }
    const nameEn = firstRow.name;
    const slug = slugify(nameEn);
    if (!slug) {
      errors.push({ row: firstRow.excelRow, field: 'product_name', message: 'Product name does not produce a valid slug.' });
      skipped++;
      continue;
    }
    if (plannedSlugs.has(slug)) {
      errors.push({ row: firstRow.excelRow, field: 'product_name', message: `Another product in this file already uses the slug '${slug}'.` });
      skipped++;
      continue;
    }
    plannedSlugs.add(slug);

    // Optional FK lookups: item_group and nav_link by name (case-insensitive).
    const navLinkId = firstRow.navLink ? (navLinkIdByLabel.get(firstRow.navLink.toLowerCase()) ?? null) : null;

    // Tags: comma-separated string → JSON array; fall back to [categoryName].
    const tagList = firstRow.tags
      ? firstRow.tags.split(',').map((t) => t.trim()).filter(Boolean)
      : firstRow.category ? [firstRow.category.split('>').pop()!.trim()] : [];

    // Category: optional — blank = no category (null). If provided, must exist-and-active or is auto-created.
    // The cell may be "Rugs" (top-level) or "Rugs > Runner" (sub-category); the product lives on the LAST part.
    const catParts = firstRow.category.split('>').map((part) => part.trim()).filter(Boolean);
    let categoryId: string | null = null;
    if (catParts.length > 2) {
      errors.push({ row: firstRow.excelRow, field: 'category', message: `Category '${firstRow.category}' is too deep. Use "Category" or "Category > Sub-category".` });
      skipped++;
      continue;
    }
    if (catParts.length) {
      let parentId: string | null = null;
      let inactiveName: string | null = null;
      for (const [depth, partName] of catParts.entries()) {
        // Sub-category slugs are prefixed with the parent slug so "Runner" can exist under two parents.
        const partSlug = depth === 0 ? slugify(partName) : `${categoryBySlug.get(slugify(catParts[0]))?.slug ?? slugify(catParts[0])}-${slugify(partName)}`;
        const found = categoryBySlug.get(partSlug);
        if (found && !found.isActive) { inactiveName = partName; break; }
        if (found) {
          parentId = found.id;
        } else {
          const newId = randomHexId(12);
          newCategoryRows.push({ id: newId, slug: partSlug, nameEn: partName, displayOrder: categoryOrder++, parentId });
          categoryBySlug.set(partSlug, { id: newId, slug: partSlug, nameEn: partName, isActive: true, parentId });
          parentId = newId;
        }
      }
      if (inactiveName) {
        errors.push({ row: firstRow.excelRow, field: 'category', message: `Category '${inactiveName}' is not active.` });
        skipped++;
        continue;
      }
      categoryId = parentId;
    }

    // Prices: INR rupees → USD minor units at the configured rate.
    const basePrice = inrRupeesToUsdMinor(firstRow.mrpInr, inrRate);
    if (basePrice <= 0) {
      errors.push({ row: firstRow.excelRow, field: 'mrp_inr', message: 'MRP converts to $0.00 at the current INR rate.' });
      skipped++;
      continue;
    }
    let baseSalePrice: number | null = null;
    if (firstRow.saleInr !== null) {
      if (firstRow.saleInr >= firstRow.mrpInr) {
        errors.push({ row: firstRow.excelRow, field: 'sale_inr', message: 'Sale price must be lower than the MRP.' });
        skipped++;
        continue;
      }
      baseSalePrice = inrRupeesToUsdMinor(firstRow.saleInr, inrRate);
    }

    const existing = productBySlug.get(slug);
    const productId = existing?.id ?? `pi-${randomHexId(12)}`;

    // Attribute cells: a bad label or an attribute that does not apply is reported on its row, the product still imports.
    if (Object.keys(firstRow.attrCells).length) {
      const chain = categoryId ? [categoryId, ...(categoryParent.get(categoryId) ? [categoryParent.get(categoryId)!] : [])] : [];
      const wanted: Record<string, string[]> = {};
      for (const [attrKey, text] of Object.entries(firstRow.attrCells)) {
        const def = attributeDefs.find((d) => d.key === attrKey);
        if (!def || !def.isActive) {
          errors.push({ row: firstRow.excelRow, field: `attr_${attrKey}`, message: `Unknown attribute '${attrKey}'.` });
          continue;
        }
        const ids: string[] = [];
        for (const label of text.split(/[,;]/).map((t) => t.trim()).filter(Boolean)) {
          const id = matchValueLabel(def, label);
          if (!id) errors.push({ row: firstRow.excelRow, field: `attr_${attrKey}`, message: `'${label}' is not a value of ${def.name}.` });
          else if (!ids.includes(id)) ids.push(id);
        }
        if (ids.length) wanted[def.id] = ids;
      }
      const { clean, issues } = validateProductAttributes(wanted, attributeDefs, chain);
      for (const issue of issues) errors.push({ row: firstRow.excelRow, field: 'attributes', message: issue.message });
      if (Object.keys(clean).length) attributeWrites.push({ productId, map: clean });
    }
    const isUpdate = Boolean(existing);

    // Build options/variants from the size rows.
    const sizeRows = productRows.filter((r) => r.sizeLabel);
    const options: Array<{ id: string; name: { en: string; hi: string }; type: 'button'; values: Array<{ id: string; label: { en: string; hi: string } }> }> = [];
    const variants: Array<{ id: string; sku: string; options: Record<string, string>; price: number; salePrice: number | null; stock: number; imageIds: string[] }> = [];
    if (sizeRows.length === 0) {
      const priceInr = firstRow.sizePriceInr ?? firstRow.mrpInr;
      variants.push({
        id: randomHexId(12),
        sku: `imp-${productId}-default`,
        options: {},
        price: inrRupeesToUsdMinor(priceInr, inrRate),
        salePrice: null,
        stock: firstRow.stock ?? DEFAULT_STOCK,
        imageIds: [],
      });
    } else {
      const optionId = randomHexId(12);
      const values: Array<{ id: string; label: { en: string; hi: string } }> = [];
      for (let vi = 0; vi < sizeRows.length; vi++) {
        const sr = sizeRows[vi];
        // M-P5: size_price_inr ALWAYS wins. The old quirk (a ₹ price embedded in the
        // size label overriding the column) is gone: it was undocumented, surprising,
        // and made the same file import differently depending on label text. A ₹ price
        // in the label is now display text only. The template Instructions say so.
        const priceInr = sr.sizePriceInr ?? firstRow.mrpInr;
        const valueId = randomHexId(12);
        values.push({ id: valueId, label: { en: sr.sizeLabel, hi: '' } });
        variants.push({
          id: randomHexId(12),
          sku: `imp-${productId}-${vi}`,
          options: { [optionId]: valueId },
          price: inrRupeesToUsdMinor(priceInr, inrRate),
          salePrice: null,
          stock: sr.stock ?? DEFAULT_STOCK,
          imageIds: [],
        });
      }
      options.push({ id: optionId, name: { en: 'Size', hi: 'आकार' }, type: 'button', values });
    }

    // Validate the whole product with the same schema the product editor uses. Imports
    // are always drafts (no images / short description, so activation can never pass);
    // re-imports keep the existing product's status.
    const input = {
      slug,
      status: 'draft' as const,
      name: { en: nameEn, hi: '' },
      shortDescription: { en: '', hi: '' },
      description: { en: firstRow.description, hi: '' },
      categoryId,
      tags: tagList,
      basePrice,
      baseSalePrice,
      images: [],
      materials: { en: firstRow.materials, hi: '' },
      care: { en: firstRow.care, hi: '' },
      options,
      variants,
    };
    const check = productInputSchema.safeParse(input);
    if (!check.success) {
      for (const issue of check.error.issues) {
        errors.push({
          row: firstRow.excelRow,
          field: String(issue.path[0] ?? 'product'),
          message: issue.message,
        });
      }
      skipped++;
      continue;
    }

    const validStatuses = ['draft', 'active', 'archived'];
    const fileStatus = validStatuses.includes(firstRow.status) ? firstRow.status : null;

    const productData: Record<string, unknown> = {
      slug,
      nameEn,
      // Stock is one shared pool per product: taken from the first row of the product's group.
      stock: firstRow.stock ?? DEFAULT_STOCK,
      nameSearch: nameEn.toLowerCase(),
      descriptionEn: firstRow.description,
      categoryId,
      tags: JSON.stringify(tagList),
      searchText: buildProductSearchText([nameEn, slug, ...tagList, variants.map((v) => v.sku).join(' ')]),
      basePrice,
      baseSalePrice,
      ...(navLinkId !== null ? { navLinkId } : {}),
      ...(firstRow.seoTitle ? { seoTitleEn: firstRow.seoTitle } : {}),
      ...(firstRow.seoDescription ? { seoDescriptionEn: firstRow.seoDescription } : {}),
      ...(firstRow.materials ? { materialsEn: firstRow.materials } : {}),
      ...(firstRow.care ? { careEn: firstRow.care } : {}),
      isFeatured: firstRow.isFeatured,
      isBestseller: firstRow.isBestseller,
      isNew: firstRow.isNew,
      ...(firstRow.returnsAllowed !== null || firstRow.exchangeAllowed !== null || firstRow.returnDays !== null
        ? { returnPolicyId: policyIdFor(firstRow.returnsAllowed, firstRow.exchangeAllowed, firstRow.returnDays) }
        : {}),
    };
    if (isUpdate) {
      // On update: apply file status if provided, else keep existing.
      if (fileStatus) productData.status = fileStatus;
      productUpdates.push({ id: productId, data: productData });
      updated++;
    } else {
      // New products always start as draft (no images → can't activate yet).
      productCreates.push({ id: productId, ...productData, status: 'draft', displayOrder: displayOrder++ });
      imported++;
    }

    if (options.length) {
      for (const o of options) {
        optionRows.push({ id: o.id, productId, nameEn: o.name.en, nameHi: o.name.hi, type: o.type, position: 0 });
        for (const [vi, v] of o.values.entries()) {
          optionValueRows.push({ id: v.id, optionId: o.id, labelEn: v.label.en, position: vi });
        }
      }
    }
    for (const [vi, v] of variants.entries()) {
      variantRows.push({
        id: v.id,
        productId,
        sku: v.sku,
        options: JSON.stringify(v.options),
        price: v.price,
        position: vi,
      });
    }
    variantCount += variants.length;
  }

  // Poisoned products whose every row failed never formed a group above — count them too.
  for (const key of poisonedKeys) {
    if (!grouped.has(key)) skipped++;
  }

  // --- Phase 3: one transaction for every write. Any failure rolls the whole import back. ---
  // Nothing valid to write (every group was skipped) → no transaction at all.
  if (productCreates.length || productUpdates.length || newCategoryRows.length || newPolicyRows.length) {
    await prisma.$transaction(async (tx) => {
    for (const row of newPolicyRows) await tx.returnPolicy.create({ data: row });
    for (const c of newCategoryRows) {
      await tx.category.upsert({
        where: { slug: c.slug },
        update: {},
        create: { id: c.id, slug: c.slug, nameEn: c.nameEn, displayOrder: c.displayOrder, isActive: true, parentId: c.parentId },
      });
    }
    for (const u of productUpdates) {
      // Rebuild options/variants from the file; images and status are left untouched.
      await tx.productVariant.deleteMany({ where: { productId: u.id } });
      await tx.productOptionValue.deleteMany({ where: { option: { productId: u.id } } });
      await tx.productOption.deleteMany({ where: { productId: u.id } });
      await tx.product.update({ where: { id: u.id }, data: u.data });
    }
    if (productCreates.length) {
      await tx.product.createMany({ data: productCreates as never[] });
    }
    if (optionRows.length) {
      await tx.productOption.createMany({ data: optionRows as never[] });
    }
    for (const w of attributeWrites) {
      await tx.productAttributeValue.deleteMany({ where: { productId: w.productId } });
      await tx.productAttributeValue.createMany({
        data: Object.entries(w.map).flatMap(([attributeId, valueIds]) => valueIds.map((valueId) => ({ productId: w.productId, attributeId, valueId }))),
      });
    }
    for (let i = 0; i < optionValueRows.length; i += 500) {
      await tx.productOptionValue.createMany({ data: optionValueRows.slice(i, i + 500) as never[] });
    }
    for (let i = 0; i < variantRows.length; i += 500) {
      await tx.productVariant.createMany({ data: variantRows.slice(i, i + 500) as never[] });
    }
    });
  }

  return {
    imported,
    updated,
    skipped,
    categories: newCategoryRows.length,
    variants: variantCount,
    // Row order, so the report reads top-to-bottom like the spreadsheet.
    errors: [...errors].sort((a, b) => a.row - b.row),
  };
}
