-- Product videos (max 2 per product, enforced in the API). Photos stay in product_images untouched.
CREATE TABLE `product_videos` (
    `id` VARCHAR(191) NOT NULL,
    `productId` VARCHAR(191) NOT NULL,
    `mediaId` VARCHAR(191) NOT NULL,
    `posterMediaId` VARCHAR(191) NULL,
    `position` INTEGER NOT NULL,

    INDEX `product_videos_productId_position_idx`(`productId`, `position`),
    UNIQUE INDEX `product_videos_productId_mediaId_key`(`productId`, `mediaId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `product_videos` ADD CONSTRAINT `product_videos_productId_fkey` FOREIGN KEY (`productId`) REFERENCES `products`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `product_videos` ADD CONSTRAINT `product_videos_mediaId_fkey` FOREIGN KEY (`mediaId`) REFERENCES `media`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE `product_videos` ADD CONSTRAINT `product_videos_posterMediaId_fkey` FOREIGN KEY (`posterMediaId`) REFERENCES `media`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
