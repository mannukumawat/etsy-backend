-- Delivery profiles + regional (per-country) variant pricing.

CREATE TABLE `shipping_profiles` (
    `id` VARCHAR(191) NOT NULL,
    `name` VARCHAR(80) NOT NULL,
    `isDefault` BOOLEAN NOT NULL DEFAULT false,
    `position` INTEGER NOT NULL DEFAULT 0,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- One default profile wrapping the existing store-wide zones, so behaviour is unchanged.
INSERT INTO `shipping_profiles` (`id`, `name`, `isDefault`, `position`, `updatedAt`)
VALUES ('default-shipping-profile', 'Standard delivery', true, 0, CURRENT_TIMESTAMP(3));

ALTER TABLE `shipping_zones` ADD COLUMN `profileId` VARCHAR(191) NOT NULL DEFAULT 'default-shipping-profile';
CREATE INDEX `shipping_zones_profileId_position_idx` ON `shipping_zones`(`profileId`, `position`);
ALTER TABLE `shipping_zones` ADD CONSTRAINT `shipping_zones_profileId_fkey` FOREIGN KEY (`profileId`) REFERENCES `shipping_profiles`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `products` ADD COLUMN `shippingProfileId` VARCHAR(191) NULL, ADD COLUMN `regionalPricingEnabled` BOOLEAN NOT NULL DEFAULT false;
CREATE INDEX `products_shippingProfileId_idx` ON `products`(`shippingProfileId`);
ALTER TABLE `products` ADD CONSTRAINT `products_shippingProfileId_fkey` FOREIGN KEY (`shippingProfileId`) REFERENCES `shipping_profiles`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE `variant_region_prices` (
    `id` VARCHAR(191) NOT NULL,
    `variantId` VARCHAR(191) NOT NULL,
    `regionKey` VARCHAR(3) NOT NULL,
    `price` INTEGER NOT NULL,

    UNIQUE INDEX `variant_region_prices_variantId_regionKey_key`(`variantId`, `regionKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `variant_region_prices` ADD CONSTRAINT `variant_region_prices_variantId_fkey` FOREIGN KEY (`variantId`) REFERENCES `product_variants`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
