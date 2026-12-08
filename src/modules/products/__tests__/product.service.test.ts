import { beforeEach, describe, expect, it, vi } from 'vitest';

// Hermetic tests for the product write path, focused on the option / value / variant id remapping:
// Prisma is mocked, no database is touched.

const mocks = vi.hoisted(() => {
  process.env.DATABASE_URL ??= 'mysql://test:test@localhost:3306/test';
  process.env.JWT_SECRET ??= 'test-only-jwt-secret-0123456789';
  const tx = {
    product: { create: vi.fn(), update: vi.fn(), updateMany: vi.fn().mockResolvedValue({ count: 1 }), deleteMany: vi.fn(), findUnique: vi.fn() },
    productImage: { deleteMany: vi.fn(), createMany: vi.fn() },
    productVideo: { deleteMany: vi.fn(), createMany: vi.fn() },
    productOption: { deleteMany: vi.fn(), create: vi.fn() },
    productOptionValue: { deleteMany: vi.fn() },
    productVariant: { deleteMany: vi.fn(), createMany: vi.fn(), findMany: vi.fn() },
    productSpec: { deleteMany: vi.fn(), createMany: vi.fn() },
    productPersonalisation: { deleteMany: vi.fn(), create: vi.fn() },
    productAttributeValue: { deleteMany: vi.fn(), createMany: vi.fn() },
    variantRegionPrice: { createMany: vi.fn() },
    inventoryAdjustment: { createMany: vi.fn(), create: vi.fn() },
  };
  return {
    tx,
    prisma: {
      product: { findUnique: vi.fn(), findUniqueOrThrow: vi.fn() },
      category: { findUnique: vi.fn(), findMany: vi.fn().mockResolvedValue([]) },
      returnPolicy: { findUnique: vi.fn(), findFirst: vi.fn().mockResolvedValue({ id: 'rpol_11_30' }) },
      processingProfile: { findUnique: vi.fn() },
      shippingProfile: { findUnique: vi.fn() },
      productVariant: { findMany: vi.fn() },
      media: { findMany: vi.fn() },
      $transaction: vi.fn(),
    },
  };
});
vi.mock('../../../shared/database/prisma.js', () => ({ prisma: mocks.prisma, assertDatabaseReachable: vi.fn() }));

import { productInputSchema } from '../product.schema.js';
import { createProduct, updateProduct } from '../product.service.js';
import { productRow } from './product.fixtures.js';

const parse = (raw: Record<string, unknown>) => productInputSchema.parse(raw);

const colorOption = (optionId: string, redId: string, blueId: string) => ({
  id: optionId,
  name: { en: 'Color' },
  type: 'swatch',
  values: [
    { id: redId, label: { en: 'Red' }, swatch: '#C04A17' },
    { id: blueId, label: { en: 'Blue' }, swatch: '#1F4E79' },
  ],
});

describe('product write path: id remapping', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.prisma.$transaction.mockImplementation(async (fn: (tx: unknown) => Promise<unknown>) => fn(mocks.tx));
    mocks.prisma.category.findUnique.mockResolvedValue({ id: 'ceramics', isActive: true, _count: { children: 0 }, parent: null });
    mocks.prisma.productVariant.findMany.mockResolvedValue([]);
    mocks.prisma.product.findUnique.mockResolvedValue(undefined);
    mocks.tx.productVariant.findMany.mockResolvedValue([]);
    mocks.tx.product.findUnique.mockResolvedValue({ stock: 0 });
    mocks.prisma.product.findUniqueOrThrow.mockResolvedValue(productRow());
  });

  it('prefixes new option, value, variant and spec ids with the product id', async () => {
    await createProduct(
      parse({
        slug: 'mug',
        name: { en: 'Mug' },
        shortDescription: { en: '' },
        description: { en: '' },
        materials: { en: '' },
        care: { en: '' },
        categoryId: 'ceramics',
        basePrice: 1500,
        options: [colorOption('color', 'red', 'blue')],
        variants: [
          { id: 'v-red', sku: 'MUG-RED', options: { color: 'red' }, price: 1500, stock: 1 },
          { id: 'v-blue', sku: 'MUG-BLUE', options: { color: 'blue' }, price: 1500, stock: 2 },
        ],
        specs: [{ id: 's1', label: { en: 'Capacity' }, value: { en: '350 ml' } }],
      }),
    );

    expect(mocks.tx.productOption.create).toHaveBeenCalledTimes(1);
    expect(mocks.tx.productOption.create).toHaveBeenCalledWith({
      data: {
        id: 'p-mug__color',
        productId: 'p-mug',
        nameEn: 'Color',
        nameHi: '',
        type: 'swatch',
        position: 0,
        values: {
          create: [
            { id: 'p-mug__color__red', labelEn: 'Red', labelHi: '', swatch: '#C04A17', position: 0 },
            { id: 'p-mug__color__blue', labelEn: 'Blue', labelHi: '', swatch: '#1F4E79', position: 1 },
          ],
        },
      },
    });
    // A variant's option map must hold the SAME final ids that were just written for the option values.
    expect(mocks.tx.productVariant.createMany).toHaveBeenCalledWith({
      data: [
        { id: 'p-mug--v-red', productId: 'p-mug', sku: 'MUG-RED', options: JSON.stringify({ 'p-mug__color': 'p-mug__color__red' }), price: 1500, salePrice: null, imageIds: '[]', isVisible: true, position: 0 },
        { id: 'p-mug--v-blue', productId: 'p-mug', sku: 'MUG-BLUE', options: JSON.stringify({ 'p-mug__color': 'p-mug__color__blue' }), price: 1500, salePrice: null, imageIds: '[]', isVisible: true, position: 1 },
      ],
    });
    expect(mocks.tx.productSpec.createMany).toHaveBeenCalledWith({
      data: [{ id: 'p-mug__spec__s1', productId: 'p-mug', labelEn: 'Capacity', labelHi: '', valueEn: '350 ml', valueHi: '', position: 0 }],
    });
  });

  it('does not add another prefix layer when the editor sends already-prefixed ids back (save round trip)', async () => {
    mocks.prisma.product.findUnique.mockResolvedValue({ id: 'p-mug' });

    await updateProduct(
      'p-mug',
      parse({
        slug: 'mug',
        name: { en: 'Mug' },
        shortDescription: { en: '' },
        description: { en: '' },
        materials: { en: '' },
        care: { en: '' },
        categoryId: 'ceramics',
        basePrice: 1500,
        options: [colorOption('p-mug__color', 'p-mug__color__red', 'p-mug__color__blue')],
        variants: [
          { id: 'p-mug--v-red', sku: 'MUG-RED', options: { 'p-mug__color': 'p-mug__color__red' }, price: 1500, stock: 1 },
          { id: 'p-mug--v-blue', sku: 'MUG-BLUE', options: { 'p-mug__color': 'p-mug__color__blue' }, price: 1500, stock: 2 },
        ],
      }),
    );

    const option = mocks.tx.productOption.create.mock.calls[0][0].data;
    expect(option.id).toBe('p-mug__color');
    expect(option.values.create.map((v: { id: string }) => v.id)).toEqual(['p-mug__color__red', 'p-mug__color__blue']);
    const variants = mocks.tx.productVariant.createMany.mock.calls[0][0].data;
    expect(variants.map((v: { id: string }) => v.id)).toEqual(['p-mug--v-red', 'p-mug--v-blue']);
    expect(variants.map((v: { options: string }) => JSON.parse(v.options))).toEqual([
      { 'p-mug__color': 'p-mug__color__red' },
      { 'p-mug__color': 'p-mug__color__blue' },
    ]);
  });

  it('prefixes only the new option when a prefixed one and a raw one are mixed', async () => {
    mocks.prisma.product.findUnique.mockResolvedValue({ id: 'p-mug' });

    await updateProduct(
      'p-mug',
      parse({
        slug: 'mug',
        name: { en: 'Mug' },
        shortDescription: { en: '' },
        description: { en: '' },
        materials: { en: '' },
        care: { en: '' },
        categoryId: 'ceramics',
        basePrice: 1500,
        options: [
          { id: 'p-mug__color', name: { en: 'Color' }, type: 'button', values: [{ id: 'p-mug__color__red', label: { en: 'Red' } }] },
          { id: 'size', name: { en: 'Size' }, type: 'button', values: [{ id: 'sm', label: { en: 'Small' } }] },
        ],
        variants: [{ id: 'v1', sku: 'MUG-RED-SM', options: { 'p-mug__color': 'p-mug__color__red', size: 'sm' }, price: 1500, stock: 1 }],
      }),
    );

    expect(mocks.tx.productOption.create.mock.calls.map((c) => c[0].data.id)).toEqual(['p-mug__color', 'p-mug__size']);
    expect(mocks.tx.productOption.create.mock.calls[1][0].data.values.create[0].id).toBe('p-mug__size__sm');
    const [variant] = mocks.tx.productVariant.createMany.mock.calls[0][0].data;
    expect(variant.id).toBe('p-mug--v1');
    expect(JSON.parse(variant.options)).toEqual({ 'p-mug__color': 'p-mug__color__red', 'p-mug__size': 'p-mug__size__sm' });
  });

  it('keeps ids unique across products: the same raw option id gets each product its own prefix', async () => {
    const body = (slug: string) =>
      parse({
        slug,
        name: { en: slug },
        shortDescription: { en: '' },
        description: { en: '' },
        materials: { en: '' },
        care: { en: '' },
        categoryId: 'ceramics',
        basePrice: 1500,
        options: [colorOption('color', 'red', 'blue')],
        variants: [
          { id: 'v-red', sku: `${slug}-red`.toUpperCase(), options: { color: 'red' }, price: 1500, stock: 1 },
          { id: 'v-blue', sku: `${slug}-blue`.toUpperCase(), options: { color: 'blue' }, price: 1500, stock: 1 },
        ],
      });

    await createProduct(body('mug'));
    await createProduct(body('bowl'));

    expect(mocks.tx.productOption.create.mock.calls.map((c) => c[0].data.id)).toEqual(['p-mug__color', 'p-bowl__color']);
  });
  const stockBody = (stock: number) => parse({
    slug: 'mug', name: { en: 'Mug' }, shortDescription: { en: '' }, description: { en: '' }, materials: { en: '' }, care: { en: '' },
    categoryId: 'ceramics', basePrice: 1500, stock,
    options: [colorOption('color', 'red', 'blue')],
    variants: [
      { id: 'p-mug--v-red', sku: 'MUG-RED', options: { color: 'red' }, price: 1500 },
      { id: 'v-blue', sku: 'MUG-BLUE', options: { color: 'blue' }, price: 1500 },
    ],
  });

  it('update: writes the shared product stock and a history row when it changes', async () => {
    mocks.prisma.product.findUnique.mockResolvedValue({ id: 'p-mug' });
    mocks.tx.product.findUnique.mockResolvedValue({ stock: 10 });

    await updateProduct('p-mug', stockBody(25));

    expect(mocks.tx.product.updateMany).toHaveBeenCalledWith({ where: { id: 'p-mug', stock: 10 }, data: { stock: 25 } });
    const rows = mocks.tx.productVariant.createMany.mock.calls[0][0].data as Array<Record<string, unknown>>;
    expect(rows.every((r) => !('stock' in r))).toBe(true);
    expect(mocks.tx.inventoryAdjustment.create.mock.calls[0][0].data).toMatchObject({ productId: 'p-mug', before: 10, after: 25, delta: 15, reason: 'correction' });
  });

  it('H1: update WITHOUT stock keeps the current pool (a sale made while the editor was open is not undone)', async () => {
    mocks.prisma.product.findUnique.mockResolvedValue({ id: 'p-mug' });
    mocks.tx.product.findUnique.mockResolvedValue({ stock: 7 });
    const body = stockBody(10) as Record<string, unknown>;
    delete body.stock;
    await updateProduct('p-mug', body as never);
    expect(mocks.tx.product.updateMany).not.toHaveBeenCalled();
    expect(mocks.tx.inventoryAdjustment.create).not.toHaveBeenCalled();
  });

  it('H1: stale stockExpected (stock changed since the page loaded) is refused with 409', async () => {
    mocks.prisma.product.findUnique.mockResolvedValue({ id: 'p-mug' });
    mocks.tx.product.findUnique.mockResolvedValue({ stock: 7 });
    await expect(updateProduct('p-mug', { ...(stockBody(12) as object), stockExpected: 10 } as never)).rejects.toMatchObject({ status: 409 });
  });

  it('update: unchanged stock writes no stock update and no history row', async () => {
    mocks.prisma.product.findUnique.mockResolvedValue({ id: 'p-mug' });
    mocks.tx.product.findUnique.mockResolvedValue({ stock: 7 });

    await updateProduct('p-mug', stockBody(7));

    expect(mocks.tx.product.update).toHaveBeenCalledTimes(1); // scalars only
    expect(mocks.tx.inventoryAdjustment.create).not.toHaveBeenCalled();
  });

  it('create: stores the initial pool on the product and logs one history row', async () => {
    await createProduct(stockBody(3));

    expect(mocks.tx.product.create.mock.calls[0][0].data.stock).toBe(3);
    expect(mocks.tx.inventoryAdjustment.create).toHaveBeenCalledTimes(1);
    expect(mocks.tx.inventoryAdjustment.create.mock.calls[0][0].data).toMatchObject({ before: 0, after: 3, delta: 3, reason: 'restock' });
  });

  const regionalBody = (enabled: boolean, regionPrices: Record<string, number>) => parse({
    slug: 'mug', name: { en: 'Mug' }, shortDescription: { en: '' }, description: { en: '' }, materials: { en: '' }, care: { en: '' },
    categoryId: 'ceramics', basePrice: 1500, stock: 1, regionalPricingEnabled: enabled,
    variants: [{ id: 'v-one', sku: 'MUG-ONE', options: {}, price: 1500, regionPrices }],
  });

  it('create: stores region price overrides with normalised keys when regional pricing is on', async () => {
    await createProduct(regionalBody(true, { in: 900, ROW: 2000 }));

    expect(mocks.tx.product.create.mock.calls[0][0].data).toMatchObject({ regionalPricingEnabled: true, shippingProfileId: null });
    const rows = mocks.tx.variantRegionPrice.createMany.mock.calls[0][0].data;
    expect(rows).toEqual([
      { variantId: 'p-mug--v-one', regionKey: 'IN', price: 900 },
      { variantId: 'p-mug--v-one', regionKey: 'ROW', price: 2000 },
    ]);
  });

  it('create: drops region prices when regional pricing is off', async () => {
    await createProduct(regionalBody(false, { IN: 900 }));
    expect(mocks.tx.variantRegionPrice.createMany).not.toHaveBeenCalled();
  });

  it('rejects invalid region keys and non-positive prices when regional pricing is on', () => {
    expect(() => regionalBody(true, { XYZ: 900 })).toThrow(/not a valid region/);
    expect(() => regionalBody(true, { IN: 0 })).toThrow(/above zero/);
    expect(() => regionalBody(false, { XYZ: 900 })).not.toThrow(); // ignored while off
  });

  it('create: zero stock logs no history row', async () => {
    await createProduct(stockBody(0));
    expect(mocks.tx.inventoryAdjustment.create).not.toHaveBeenCalled();
  });
});

describe('product write path: transaction shape', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.prisma.$transaction.mockImplementation(async (fn: (tx: unknown) => Promise<unknown>) => fn(mocks.tx));
    mocks.prisma.category.findUnique.mockResolvedValue({ id: 'ceramics', isActive: true, _count: { children: 0 }, parent: null });
    mocks.prisma.productVariant.findMany.mockResolvedValue([]);
    mocks.prisma.product.findUnique.mockResolvedValue(undefined);
    mocks.tx.productVariant.findMany.mockResolvedValue([]);
    mocks.tx.product.findUnique.mockResolvedValue({ stock: 0 });
    mocks.prisma.product.findUniqueOrThrow.mockResolvedValue(productRow());
  });

  const body = () => parse({ slug: 'mug', name: { en: 'Mug' }, shortDescription: { en: '' }, description: { en: '' }, materials: { en: '' }, care: { en: '' }, categoryId: 'ceramics', basePrice: 1500, variants: [{ id: 'v1', sku: 'MUG-1', price: 1500, stock: 1 }] });

  it('update: rewrites the product row, clears all children, then recreates them — all inside one transaction', async () => {
    mocks.prisma.product.findUnique.mockResolvedValue({ id: 'p-mug' });

    await updateProduct('p-mug', body());

    expect(mocks.prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(mocks.prisma.$transaction).toHaveBeenCalledWith(expect.any(Function), { maxWait: 10_000, timeout: 30_000 });
    expect(mocks.tx.product.create).not.toHaveBeenCalled();
    const order = (fn: { mock: { invocationCallOrder: number[] } }) => fn.mock.invocationCallOrder[0];
    const clears = [mocks.tx.productImage.deleteMany, mocks.tx.productOption.deleteMany, mocks.tx.productVariant.deleteMany, mocks.tx.productSpec.deleteMany].map(order);
    expect(order(mocks.tx.product.update)).toBeLessThan(Math.min(...clears));
    expect(Math.max(...clears)).toBeLessThan(order(mocks.tx.productVariant.createMany));
  });

  it('update: answers 404 for an unknown product without opening a transaction', async () => {
    mocks.prisma.product.findUnique.mockResolvedValue(null);

    await expect(updateProduct('p-missing', body())).rejects.toMatchObject({ status: 404, code: 'not_found', message: 'Product not found.' });
    expect(mocks.prisma.$transaction).not.toHaveBeenCalled();
  });

  it('create: a failing child write aborts the whole save (nothing is returned or re-read)', async () => {
    mocks.tx.productVariant.createMany.mockRejectedValue(new Error('variant insert failed'));

    await expect(createProduct(body())).rejects.toThrow('variant insert failed');
    expect(mocks.prisma.product.findUniqueOrThrow).not.toHaveBeenCalled();
  });
});

describe('product write path: personalisation fields', () => {
  const base = {
    slug: 'mug', name: { en: 'Mug' }, shortDescription: { en: '' }, description: { en: '' }, materials: { en: '' }, care: { en: '' },
    categoryId: 'ceramics', basePrice: 1500,
    variants: [{ id: 'default', sku: 'MUG-1', options: {}, price: 1500 }],
  };

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.tx.productVariant.createMany.mockReset(); // an earlier test makes it reject
    mocks.prisma.$transaction.mockImplementation(async (fn: (tx: unknown) => Promise<unknown>) => fn(mocks.tx));
    mocks.prisma.category.findUnique.mockResolvedValue({ id: 'ceramics', isActive: true, _count: { children: 0 }, parent: null });
    mocks.prisma.productVariant.findMany.mockResolvedValue([]);
    mocks.prisma.product.findUnique.mockResolvedValue(undefined);
    mocks.tx.productVariant.findMany.mockResolvedValue([]);
    mocks.tx.product.findUnique.mockResolvedValue({ stock: 0 });
    mocks.prisma.product.findUniqueOrThrow.mockResolvedValue(productRow());
  });

  it('creates a prefixed row per field (text without options, list with options), in order', async () => {
    await createProduct(parse({
      ...base,
      personalisations: [
        { id: 'size', title: 'Custom size', type: 'text', required: true, maxLength: 120, instructions: 'Width x length' },
        { id: 'col', title: 'Colour', type: 'list', options: [{ id: 'r', label: 'Red' }, { id: 'b', label: 'Blue' }] },
      ],
    }));

    expect(mocks.tx.productPersonalisation.create).toHaveBeenCalledTimes(2);
    expect(mocks.tx.productPersonalisation.create.mock.calls[0][0]).toEqual({
      data: { id: 'p-mug__pers__size', productId: 'p-mug', position: 0, title: 'Custom size', type: 'text', required: true, maxLength: 120, instructions: 'Width x length', options: undefined },
    });
    expect(mocks.tx.productPersonalisation.create.mock.calls[1][0].data).toMatchObject({
      id: 'p-mug__pers__col', position: 1, type: 'list', required: false, maxLength: 256,
      options: { create: [
        { id: 'p-mug__pers__col__opt__r', label: 'Red', position: 0 },
        { id: 'p-mug__pers__col__opt__b', label: 'Blue', position: 1 },
      ] },
    });
  });

  it('replaces the fields on update and keeps already-prefixed ids stable (no extra prefix layer)', async () => {
    mocks.prisma.product.findUnique.mockResolvedValue({ id: 'p-mug' });

    await updateProduct('p-mug', parse({
      ...base,
      personalisations: [{ id: 'p-mug__pers__col', title: 'Colour', type: 'list', options: [{ id: 'p-mug__pers__col__opt__r', label: 'Red' }] }],
    }));

    expect(mocks.tx.productPersonalisation.deleteMany).toHaveBeenCalledWith({ where: { productId: 'p-mug' } });
    const data = mocks.tx.productPersonalisation.create.mock.calls[0][0].data;
    expect(data.id).toBe('p-mug__pers__col');
    expect(data.options.create[0].id).toBe('p-mug__pers__col__opt__r');
  });

  it('writes no personalisation rows when the product has none', async () => {
    await createProduct(parse(base));
    expect(mocks.tx.productPersonalisation.create).not.toHaveBeenCalled();
  });
});
