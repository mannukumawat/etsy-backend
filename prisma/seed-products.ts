import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

const categories = [
  { id: "cat_jewelry", slug: "jewelry", name: "Jewelry & Accessories" },
  { id: "cat_home", slug: "home-decor", name: "Home & Living" },
  { id: "cat_art", slug: "art-crafts", name: "Art & Crafts" },
  { id: "cat_bags", slug: "bags-purses", name: "Bags & Purses" },
  { id: "cat_bath", slug: "bath-beauty", name: "Bath & Beauty" },
];

const products = [
  // ── Jewelry & Accessories (3) ──
  { name: "Silver Hoop Earrings", slug: "silver-hoop-earrings", price: 1899, cat: "cat_jewelry", desc: "Sterling silver hoop earrings, lightweight and hypoallergenic.", tags: ["earrings", "silver", "jewelry", "hoop"], img: "https://images.unsplash.com/photo-1630019852942-f89202989a59?w=800" },
  { name: "Custom Name Necklace", slug: "custom-name-necklace", price: 2999, cat: "cat_jewelry", desc: "Personalized name necklace in gold-plated stainless steel.", tags: ["necklace", "custom", "jewelry", "gold"], img: "https://images.unsplash.com/photo-1599643478518-a784e5dc4c8f?w=800" },
  { name: "Beaded Charm Bracelet", slug: "beaded-charm-bracelet", price: 1499, cat: "cat_jewelry", desc: "Handmade beaded bracelet with silver charms and natural stones.", tags: ["bracelet", "beaded", "charm", "handmade"], img: "https://images.unsplash.com/photo-1611591437281-460bfbe1220a?w=800" },

  // ── Home & Living (3) ──
  { name: "Handmade Ceramic Mug", slug: "handmade-ceramic-mug", price: 1299, cat: "cat_home", desc: "Beautiful handcrafted ceramic mug, perfect for your morning coffee.", tags: ["ceramic", "mug", "handmade", "kitchen"], img: "https://images.unsplash.com/photo-1514228742587-6b1558fcca3d?w=800" },
  { name: "Scented Soy Candle", slug: "scented-soy-candle", price: 899, cat: "cat_home", desc: "Hand-poured soy wax candle with lavender essential oil.", tags: ["candle", "soy", "lavender", "home"], img: "https://images.unsplash.com/photo-1602028915047-37269d1a73f7?w=800" },
  { name: "Embroidered Cushion Cover", slug: "embroidered-cushion-cover", price: 2199, cat: "cat_home", desc: "Hand-embroidered cushion cover with floral pattern, 18x18 inches.", tags: ["cushion", "embroidered", "home-decor", "floral"], img: "https://images.unsplash.com/photo-1629949009765-40fc74c9ec21?w=800" },

  // ── Art & Crafts (2) ──
  { name: "Macrame Wall Hanging", slug: "macrame-wall-hanging", price: 3499, cat: "cat_art", desc: "Boho-style macrame wall decor, hand-knotted with natural cotton rope.", tags: ["macrame", "wall-decor", "boho", "handmade"], img: "https://images.unsplash.com/photo-1622227056993-6e7f88420855?w=800" },
  { name: "Wooden Phone Stand", slug: "wooden-phone-stand", price: 999, cat: "cat_art", desc: "Minimalist walnut wood phone and tablet stand for desk.", tags: ["wood", "phone-stand", "desk", "minimalist"], img: "https://images.unsplash.com/photo-1586105251261-72a756497a11?w=800" },

  // ── Bags & Purses (2) ──
  { name: "Vintage Leather Wallet", slug: "vintage-leather-wallet", price: 2499, cat: "cat_bags", desc: "Classic leather wallet with multiple card slots and coin pocket.", tags: ["leather", "wallet", "vintage", "accessory"], img: "https://images.unsplash.com/photo-1627123424574-724758594e93?w=800" },
  { name: "Organic Cotton Tote Bag", slug: "organic-cotton-tote-bag", price: 1599, cat: "cat_bags", desc: "Eco-friendly reusable tote bag made from 100% organic cotton.", tags: ["tote", "bag", "organic", "eco"], img: "https://images.unsplash.com/photo-1597633425046-08f5110420b5?w=800" },

  // ── Bath & Beauty (2) ──
  { name: "Handmade Soap Bar Set", slug: "handmade-soap-bar-set", price: 1199, cat: "cat_bath", desc: "Set of 3 natural handmade soaps with shea butter and essential oils.", tags: ["soap", "handmade", "natural", "skincare"], img: "https://images.unsplash.com/photo-1600857062241-98e5dba7f214?w=800" },
  { name: "Lavender Bath Bomb Gift Box", slug: "lavender-bath-bomb-gift-box", price: 1699, cat: "cat_bath", desc: "Set of 6 lavender bath bombs, handmade with essential oils and dried flowers.", tags: ["bath-bomb", "lavender", "gift", "spa"], img: "https://images.unsplash.com/photo-1570194065650-d99fb4ee5b4a?w=800" },
];

async function main() {
  // Seed email templates (required for registration/password-reset)
  await prisma.$executeRawUnsafe(`
    INSERT IGNORE INTO email_templates (\`key\`, label, subject, body) VALUES
    ('registration_otp', 'Registration OTP', 'Verify your email', 'Hello,\\n\\nUse this verification code to create your account:\\n\\n{{code}}\\n\\nThis code expires in {{expiresMinutes}} minutes. If you did not request it, you can safely ignore this email.'),
    ('password_reset_otp', 'Password reset OTP', 'Reset your password', 'Hello {{name}},\\n\\nUse this verification code to reset your password:\\n\\n{{code}}\\n\\nThis code expires in {{expiresMinutes}} minutes. If you did not request it, you can safely ignore this email.'),
    ('contact_reply', 'Customer message reply', 'Re: {{subject}} [{{reference}}]', 'Hello {{name}},\\n\\n{{reply}}\\n\\n--- Your original message ---\\n{{originalMessage}}')
  `);
  console.log("✓ Email templates seeded");

  // Seed categories
  for (const c of categories) {
    await prisma.category.upsert({
      where: { id: c.id },
      update: {},
      create: { id: c.id, slug: c.slug, nameEn: c.name, displayOrder: categories.indexOf(c) },
    });
    console.log(`✓ Category: ${c.name}`);
  }

  // Seed products with media + images
  for (const p of products) {
    const prodId = `prod_${p.slug}`;
    const mediaId = `media_${p.slug}`;
    const searchText = `${p.name.toLowerCase()} ${p.tags.join(" ")}`;

    await prisma.media.upsert({
      where: { id: mediaId },
      update: {},
      create: {
        id: mediaId,
        fileName: `${p.slug}.jpg`,
        mimeType: "image/jpeg",
        sizeBytes: 50000,
        width: 800,
        height: 800,
        altEn: p.name,
        cloudinaryUrl: p.img,
        source: "seed",
      },
    });

    await prisma.product.upsert({
      where: { id: prodId },
      update: {},
      create: {
        id: prodId,
        slug: p.slug,
        status: "active",
        nameEn: p.name,
        nameSearch: p.name.toLowerCase(),
        shortDescriptionEn: p.desc,
        descriptionEn: p.desc,
        tags: JSON.stringify(p.tags),
        searchText,
        basePrice: p.price,
        stock: Math.floor(Math.random() * 50) + 10,
        categoryId: p.cat,
        variants: {
          create: {
            id: `var_${p.slug}`,
            sku: `SKU-${p.slug.toUpperCase()}`,
            options: "{}",
            price: p.price,
          },
        },
        images: {
          create: {
            id: `pimg_${p.slug}`,
            mediaId,
            position: 0,
            altEn: p.name,
          },
        },
      },
    });
    console.log(`✓ ${p.name} → ${p.cat}`);
  }

  console.log("\n✅ Done!");
  console.log("   5 categories");
  console.log("   12 products (Jewelry: 3, Home: 3, Art: 2, Bags: 2, Bath: 2)");
  console.log("   12 images");
}

main()
  .catch(console.error)
  .finally(() => prisma.$disconnect());
