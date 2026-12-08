-- Restock requests + Offers (Phase 7a).
ALTER TABLE `products` ADD COLUMN `allowRestockRequests` BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE `products` ADD COLUMN `allowOffers` BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE `restock_requests` (
    `id` VARCHAR(191) NOT NULL,
    `productId` VARCHAR(191) NOT NULL,
    `email` VARCHAR(191) NOT NULL,
    `customerId` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `notifiedAt` DATETIME(3) NULL,

    UNIQUE INDEX `restock_requests_productId_email_key`(`productId`, `email`),
    INDEX `restock_requests_productId_notifiedAt_idx`(`productId`, `notifiedAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `offers` (
    `id` VARCHAR(191) NOT NULL,
    `productId` VARCHAR(191) NOT NULL,
    `variantId` VARCHAR(191) NULL,
    `customerId` VARCHAR(191) NOT NULL,
    `quantity` INTEGER NOT NULL DEFAULT 1,
    `amount` INTEGER NOT NULL,
    `message` VARCHAR(300) NOT NULL DEFAULT '',
    `status` VARCHAR(20) NOT NULL DEFAULT 'pending',
    `counterAmount` INTEGER NULL,
    `agreedAmount` INTEGER NULL,
    `expiresAt` DATETIME(3) NOT NULL,
    `decidedAt` DATETIME(3) NULL,
    `usedAt` DATETIME(3) NULL,
    `orderId` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),

    INDEX `offers_customerId_status_idx`(`customerId`, `status`),
    INDEX `offers_productId_status_idx`(`productId`, `status`),
    INDEX `offers_status_createdAt_idx`(`status`, `createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `restock_requests` ADD CONSTRAINT `restock_requests_productId_fkey` FOREIGN KEY (`productId`) REFERENCES `products`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `restock_requests` ADD CONSTRAINT `restock_requests_customerId_fkey` FOREIGN KEY (`customerId`) REFERENCES `customers`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE `offers` ADD CONSTRAINT `offers_productId_fkey` FOREIGN KEY (`productId`) REFERENCES `products`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `offers` ADD CONSTRAINT `offers_customerId_fkey` FOREIGN KEY (`customerId`) REFERENCES `customers`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

INSERT INTO `email_templates` (`key`, `label`, `subject`, `body`) VALUES
('restock_alert', 'Back in stock alert', '{{productName}} is back in stock', 'Hello,\n\nGood news: {{productName}} is back in stock.\n\nGet it here before it sells out again:\n{{productUrl}}'),
('offer_decision', 'Offer decision', 'Update on your offer for {{productName}}', 'Hello {{name}},\n\n{{message}}\n\nProduct: {{productName}}\nYour offer: {{offerAmount}}\n{{details}}\n\nSee your offers: {{offersUrl}}');
