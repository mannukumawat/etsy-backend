-- Personalisation: buyer-filled custom fields per product, and the values saved on order lines.
CREATE TABLE `product_personalisations` (
    `id` VARCHAR(191) NOT NULL,
    `productId` VARCHAR(191) NOT NULL,
    `position` INTEGER NOT NULL DEFAULT 0,
    `title` VARCHAR(45) NOT NULL,
    `type` VARCHAR(8) NOT NULL DEFAULT 'text',
    `required` BOOLEAN NOT NULL DEFAULT false,
    `maxLength` INTEGER NOT NULL DEFAULT 256,
    `instructions` VARCHAR(200) NOT NULL DEFAULT '',

    INDEX `product_personalisations_productId_position_idx`(`productId`, `position`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `personalisation_options` (
    `id` VARCHAR(191) NOT NULL,
    `personalisationId` VARCHAR(191) NOT NULL,
    `label` VARCHAR(60) NOT NULL,
    `position` INTEGER NOT NULL DEFAULT 0,

    INDEX `personalisation_options_personalisationId_position_idx`(`personalisationId`, `position`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `order_line_personalisations` (
    `id` VARCHAR(191) NOT NULL,
    `orderLineId` VARCHAR(191) NOT NULL,
    `personalisationId` VARCHAR(191) NOT NULL DEFAULT '',
    `title` VARCHAR(45) NOT NULL,
    `value` TEXT NOT NULL,

    INDEX `order_line_personalisations_orderLineId_idx`(`orderLineId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `product_personalisations` ADD CONSTRAINT `product_personalisations_productId_fkey` FOREIGN KEY (`productId`) REFERENCES `products`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `personalisation_options` ADD CONSTRAINT `personalisation_options_personalisationId_fkey` FOREIGN KEY (`personalisationId`) REFERENCES `product_personalisations`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `order_line_personalisations` ADD CONSTRAINT `order_line_personalisations_orderLineId_fkey` FOREIGN KEY (`orderLineId`) REFERENCES `order_lines`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
