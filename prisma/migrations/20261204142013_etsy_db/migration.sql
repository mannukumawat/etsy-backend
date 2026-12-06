/*
  Warnings:

  - You are about to alter the column `languages` on the `customers` table. The data in that column could be lost. The data in that column will be cast from `VarChar(200)` to `VarChar(191)`.
  - You are about to alter the column `occupation` on the `customers` table. The data in that column could be lost. The data in that column will be cast from `VarChar(200)` to `VarChar(191)`.
  - You are about to alter the column `balanceMinor` on the `wallet_balances` table. The data in that column could be lost. The data in that column will be cast from `BigInt` to `Int`.
  - You are about to alter the column `amountMinor` on the `wallet_topups` table. The data in that column could be lost. The data in that column will be cast from `BigInt` to `Int`.
  - You are about to alter the column `amountMinor` on the `wallet_transactions` table. The data in that column could be lost. The data in that column will be cast from `BigInt` to `Int`.
  - You are about to drop the `admin_audit_log` table. If the table is not empty, all the data it contains will be lost.
  - You are about to drop the `owner_password_reset_tokens` table. If the table is not empty, all the data it contains will be lost.
  - You are about to drop the `payment_recoveries` table. If the table is not empty, all the data it contains will be lost.

*/
-- DropForeignKey
ALTER TABLE `products` DROP FOREIGN KEY `products_categoryId_fkey`;

-- DropIndex
DROP INDEX `coupon_redemptions_couponId_customerKey_idx` ON `coupon_redemptions`;

-- AlterTable
ALTER TABLE `categories` MODIFY `descriptionEn` TEXT NOT NULL DEFAULT '',
    MODIFY `descriptionHi` TEXT NOT NULL DEFAULT '';

-- AlterTable
ALTER TABLE `collection_sections` MODIFY `productIds` TEXT NOT NULL DEFAULT '[]';

-- AlterTable
ALTER TABLE `collections` MODIFY `subtitleEn` TEXT NOT NULL DEFAULT '',
    MODIFY `subtitleHi` TEXT NOT NULL DEFAULT '',
    MODIFY `descriptionEn` TEXT NOT NULL DEFAULT '',
    MODIFY `descriptionHi` TEXT NOT NULL DEFAULT '';

-- AlterTable
ALTER TABLE `contact_messages` ALTER COLUMN `updatedAt` DROP DEFAULT;

-- AlterTable
ALTER TABLE `coupons` MODIFY `description` TEXT NOT NULL DEFAULT '',
    MODIFY `productIds` TEXT NOT NULL DEFAULT '[]',
    MODIFY `categoryIds` TEXT NOT NULL DEFAULT '[]';

-- AlterTable
ALTER TABLE `currency_settings` MODIFY `autoSyncError` TEXT NOT NULL DEFAULT '';

-- AlterTable
ALTER TABLE `customers` ADD COLUMN `lastLoginAt` DATETIME(3) NULL,
    ADD COLUMN `loginCountry` VARCHAR(191) NULL,
    ADD COLUMN `prefCurrency` VARCHAR(191) NULL,
    ADD COLUMN `timezone` VARCHAR(191) NULL,
    MODIFY `avatarUrl` VARCHAR(191) NULL,
    MODIFY `gender` VARCHAR(191) NULL,
    MODIFY `languages` VARCHAR(191) NULL,
    MODIFY `occupation` VARCHAR(191) NULL,
    MODIFY `pincode` VARCHAR(191) NULL,
    MODIFY `city` VARCHAR(191) NULL,
    MODIFY `state` VARCHAR(191) NULL,
    MODIFY `dateOfBirth` VARCHAR(191) NULL,
    MODIFY `maritalStatus` VARCHAR(191) NULL,
    MODIFY `numberOfKids` VARCHAR(191) NULL,
    MODIFY `education` VARCHAR(191) NULL,
    MODIFY `monthlyIncome` VARCHAR(191) NULL;

-- AlterTable
ALTER TABLE `email_templates` ALTER COLUMN `updatedAt` DROP DEFAULT;

-- AlterTable
ALTER TABLE `inventory_adjustments` MODIFY `note` TEXT NOT NULL DEFAULT '';

-- AlterTable
ALTER TABLE `media` ADD COLUMN `cloudinaryId` VARCHAR(191) NULL,
    ADD COLUMN `cloudinaryUrl` TEXT NULL,
    MODIFY `altEn` TEXT NOT NULL DEFAULT '',
    MODIFY `altHi` TEXT NOT NULL DEFAULT '',
    MODIFY `data` LONGBLOB NULL;

-- AlterTable
ALTER TABLE `order_lines` MODIFY `imageUrl` TEXT NOT NULL DEFAULT '';

-- AlterTable
ALTER TABLE `product_variants` MODIFY `options` TEXT NOT NULL DEFAULT '{}',
    MODIFY `imageIds` TEXT NOT NULL DEFAULT '[]';

-- AlterTable
ALTER TABLE `products` MODIFY `shortDescriptionEn` TEXT NOT NULL DEFAULT '',
    MODIFY `shortDescriptionHi` TEXT NOT NULL DEFAULT '',
    MODIFY `descriptionEn` TEXT NOT NULL DEFAULT '',
    MODIFY `descriptionHi` TEXT NOT NULL DEFAULT '',
    MODIFY `categoryId` VARCHAR(191) NULL,
    MODIFY `tags` TEXT NOT NULL DEFAULT '[]',
    MODIFY `searchText` TEXT NOT NULL DEFAULT '',
    MODIFY `materialsEn` TEXT NOT NULL DEFAULT '',
    MODIFY `materialsHi` TEXT NOT NULL DEFAULT '',
    MODIFY `careEn` TEXT NOT NULL DEFAULT '',
    MODIFY `careHi` TEXT NOT NULL DEFAULT '',
    MODIFY `seoDescriptionEn` TEXT NOT NULL DEFAULT '',
    MODIFY `seoDescriptionHi` TEXT NOT NULL DEFAULT '';

-- AlterTable
ALTER TABLE `refunds` ALTER COLUMN `updated_at` DROP DEFAULT;

-- AlterTable
ALTER TABLE `shipping_settings` MODIFY `unsupportedMessageEn` TEXT NOT NULL DEFAULT 'We don''t currently ship to this destination.',
    MODIFY `unsupportedMessageHi` TEXT NOT NULL DEFAULT '';

-- AlterTable
ALTER TABLE `shipping_zones` MODIFY `countries` TEXT NOT NULL DEFAULT '[]';

-- AlterTable
ALTER TABLE `store_settings` ADD COLUMN `refundShipping` BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN `refundTax` BOOLEAN NOT NULL DEFAULT true,
    MODIFY `taglineEn` TEXT NOT NULL DEFAULT '',
    MODIFY `taglineHi` TEXT NOT NULL DEFAULT '',
    MODIFY `contactAddress` TEXT NOT NULL DEFAULT '',
    MODIFY `contactHoursEn` TEXT NOT NULL DEFAULT '',
    MODIFY `contactHoursHi` TEXT NOT NULL DEFAULT '';

-- AlterTable
ALTER TABLE `wallet_balances` MODIFY `balanceMinor` INTEGER NOT NULL DEFAULT 0,
    ALTER COLUMN `updatedAt` DROP DEFAULT;

-- AlterTable
ALTER TABLE `wallet_topups` MODIFY `amountMinor` INTEGER NOT NULL,
    ALTER COLUMN `updatedAt` DROP DEFAULT;

-- AlterTable
ALTER TABLE `wallet_transactions` MODIFY `amountMinor` INTEGER NOT NULL;

-- DropTable
DROP TABLE `admin_audit_log`;

-- DropTable
DROP TABLE `owner_password_reset_tokens`;

-- DropTable
DROP TABLE `payment_recoveries`;

-- CreateTable
CREATE TABLE `supported_languages` (
    `id` VARCHAR(191) NOT NULL,
    `code` VARCHAR(191) NOT NULL,
    `name` VARCHAR(191) NOT NULL,
    `enabled` BOOLEAN NOT NULL DEFAULT true,
    `position` INTEGER NOT NULL DEFAULT 0,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `supported_languages_code_key`(`code`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `supported_regions` (
    `id` VARCHAR(191) NOT NULL,
    `code` VARCHAR(191) NOT NULL,
    `name` VARCHAR(191) NOT NULL,
    `languageCode` VARCHAR(191) NOT NULL,
    `currency` VARCHAR(191) NOT NULL,
    `enabled` BOOLEAN NOT NULL DEFAULT true,
    `position` INTEGER NOT NULL DEFAULT 0,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `supported_regions_code_key`(`code`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `products` ADD CONSTRAINT `products_categoryId_fkey` FOREIGN KEY (`categoryId`) REFERENCES `categories`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- RedefineIndex
CREATE INDEX `customer_bank_accounts_customer_id_idx` ON `customer_bank_accounts`(`customer_id`);
DROP INDEX `idx_bac_customer` ON `customer_bank_accounts`;

-- RedefineIndex
CREATE INDEX `exchange_events_exchange_id_idx` ON `exchange_events`(`exchange_id`);
DROP INDEX `idx_eev_exchange` ON `exchange_events`;

-- RedefineIndex
CREATE INDEX `exchange_requests_order_line_id_idx` ON `exchange_requests`(`order_line_id`);
DROP INDEX `idx_exchange_line` ON `exchange_requests`;

-- RedefineIndex
CREATE INDEX `exchange_requests_order_id_idx` ON `exchange_requests`(`order_id`);
DROP INDEX `idx_exchange_order` ON `exchange_requests`;

-- RedefineIndex
CREATE INDEX `exchange_requests_status_idx` ON `exchange_requests`(`status`);
DROP INDEX `idx_exchange_status` ON `exchange_requests`;

-- RedefineIndex
CREATE UNIQUE INDEX `exchange_requests_reference_key` ON `exchange_requests`(`reference`);
DROP INDEX `uq_exchange_reference` ON `exchange_requests`;

-- RedefineIndex
CREATE INDEX `refunds_order_id_idx` ON `refunds`(`order_id`);
DROP INDEX `idx_refund_order` ON `refunds`;

-- RedefineIndex
CREATE UNIQUE INDEX `refunds_return_id_key` ON `refunds`(`return_id`);
DROP INDEX `uq_refund_return` ON `refunds`;

-- RedefineIndex
CREATE INDEX `return_events_return_id_idx` ON `return_events`(`return_id`);
DROP INDEX `idx_rev_return` ON `return_events`;

-- RedefineIndex
CREATE INDEX `return_requests_order_id_idx` ON `return_requests`(`order_id`);
DROP INDEX `idx_return_order` ON `return_requests`;

-- RedefineIndex
CREATE INDEX `return_requests_status_idx` ON `return_requests`(`status`);
DROP INDEX `idx_return_status` ON `return_requests`;

-- RedefineIndex
CREATE UNIQUE INDEX `return_requests_reference_key` ON `return_requests`(`reference`);
DROP INDEX `uq_return_reference` ON `return_requests`;
