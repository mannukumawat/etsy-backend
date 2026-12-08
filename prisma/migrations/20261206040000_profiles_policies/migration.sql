-- Processing profiles, return/exchange policies, and orders.dispatchBy.

CREATE TABLE `processing_profiles` (
    `id` VARCHAR(191) NOT NULL,
    `name` VARCHAR(80) NOT NULL,
    `kind` VARCHAR(20) NOT NULL DEFAULT 'ready_to_dispatch',
    `minDays` INTEGER NOT NULL DEFAULT 1,
    `maxDays` INTEGER NOT NULL DEFAULT 2,
    `unit` VARCHAR(8) NOT NULL DEFAULT 'days',
    `isDefault` BOOLEAN NOT NULL DEFAULT false,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `return_policies` (
    `id` VARCHAR(191) NOT NULL,
    `name` VARCHAR(80) NOT NULL,
    `returnsAccepted` BOOLEAN NOT NULL DEFAULT true,
    `exchangesAccepted` BOOLEAN NOT NULL DEFAULT true,
    `windowDays` INTEGER NOT NULL DEFAULT 30,
    `isDefault` BOOLEAN NOT NULL DEFAULT false,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- Seed processing profiles (store default: Ready to dispatch 1-2 days).
INSERT INTO `processing_profiles` (`id`, `name`, `kind`, `minDays`, `maxDays`, `unit`, `isDefault`, `updatedAt`) VALUES
  ('pp_made_3_5', 'Made to order 3-5 days', 'made_to_order', 3, 5, 'days', false, CURRENT_TIMESTAMP(3)),
  ('pp_made_5_10', 'Made to order 5-10 days', 'made_to_order', 5, 10, 'days', false, CURRENT_TIMESTAMP(3)),
  ('pp_ready_1_2', 'Ready to dispatch 1-2 days', 'ready_to_dispatch', 1, 2, 'days', true, CURRENT_TIMESTAMP(3)),
  ('pp_ready_1_3', 'Ready to dispatch 1-3 days', 'ready_to_dispatch', 1, 3, 'days', false, CURRENT_TIMESTAMP(3));

-- One return policy per distinct (returns, exchanges, window) combination already on products.
-- Windows snap to the allowed set 7/14/30/45/60/90 days.
INSERT INTO `return_policies` (`id`, `name`, `returnsAccepted`, `exchangesAccepted`, `windowDays`, `isDefault`, `updatedAt`)
SELECT
  CONCAT('rpol_', IF(t.r, 1, 0), IF(t.e, 1, 0), '_', t.d),
  CASE
    WHEN t.r AND t.e THEN CONCAT('Returns and exchanges ', t.d, ' days')
    WHEN t.r THEN CONCAT('Returns only ', t.d, ' days')
    WHEN t.e THEN CONCAT('Exchanges only ', t.d, ' days')
    ELSE 'No returns or exchanges'
  END,
  t.r, t.e, t.d, false, CURRENT_TIMESTAMP(3)
FROM (
  SELECT DISTINCT
    `returnsAllowed` AS r,
    `exchangeAllowed` AS e,
    CASE WHEN `returnDays` <= 10 THEN 7 WHEN `returnDays` <= 21 THEN 14 WHEN `returnDays` <= 37 THEN 30 WHEN `returnDays` <= 52 THEN 45 WHEN `returnDays` <= 75 THEN 60 ELSE 90 END AS d
  FROM `products`
) t;

-- The default policy always exists: "Returns and exchanges 30 days".
INSERT IGNORE INTO `return_policies` (`id`, `name`, `returnsAccepted`, `exchangesAccepted`, `windowDays`, `isDefault`, `updatedAt`)
VALUES ('rpol_11_30', 'Returns and exchanges 30 days', true, true, 30, false, CURRENT_TIMESTAMP(3));
UPDATE `return_policies` SET `isDefault` = true WHERE `id` = 'rpol_11_30';

ALTER TABLE `products` ADD COLUMN `returnPolicyId` VARCHAR(191) NULL, ADD COLUMN `processingProfileId` VARCHAR(191) NULL;

UPDATE `products` SET `returnPolicyId` = CONCAT('rpol_', IF(`returnsAllowed`, 1, 0), IF(`exchangeAllowed`, 1, 0), '_',
  CASE WHEN `returnDays` <= 10 THEN 7 WHEN `returnDays` <= 21 THEN 14 WHEN `returnDays` <= 37 THEN 30 WHEN `returnDays` <= 52 THEN 45 WHEN `returnDays` <= 75 THEN 60 ELSE 90 END);

ALTER TABLE `products` DROP COLUMN `returnsAllowed`, DROP COLUMN `exchangeAllowed`, DROP COLUMN `returnDays`;

CREATE INDEX `products_returnPolicyId_idx` ON `products`(`returnPolicyId`);
CREATE INDEX `products_processingProfileId_idx` ON `products`(`processingProfileId`);
ALTER TABLE `products` ADD CONSTRAINT `products_returnPolicyId_fkey` FOREIGN KEY (`returnPolicyId`) REFERENCES `return_policies`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE `products` ADD CONSTRAINT `products_processingProfileId_fkey` FOREIGN KEY (`processingProfileId`) REFERENCES `processing_profiles`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE `orders` ADD COLUMN `dispatchBy` DATETIME(3) NULL;
CREATE INDEX `orders_dispatchBy_idx` ON `orders`(`dispatchBy`);
