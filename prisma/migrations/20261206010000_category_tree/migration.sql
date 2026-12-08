-- Category tree (2 levels): categories get a parent; Item Groups are removed.
ALTER TABLE `products` DROP FOREIGN KEY `products_itemGroupId_fkey`;
ALTER TABLE `products` DROP COLUMN `itemGroupId`;
DROP TABLE `item_groups`;

ALTER TABLE `categories` ADD COLUMN `parentId` VARCHAR(191) NULL;
CREATE INDEX `categories_parentId_displayOrder_idx` ON `categories`(`parentId`, `displayOrder`);
ALTER TABLE `categories` ADD CONSTRAINT `categories_parentId_fkey` FOREIGN KEY (`parentId`) REFERENCES `categories`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
