-- One open offer per customer per product, enforced by the database (race-safe).
ALTER TABLE `offers` ADD COLUMN `openKey` VARCHAR(191) NULL;

-- Backfill: the oldest live open offer of each (customer, product) keeps the key; any extra duplicates stay keyless.
UPDATE `offers` o
JOIN (
  SELECT MIN(`id`) AS `id` FROM `offers`
  WHERE `status` IN ('pending', 'countered', 'accepted') AND `expiresAt` > NOW(3)
  GROUP BY `customerId`, `productId`
) x ON o.`id` = x.`id`
SET o.`openKey` = CONCAT(o.`customerId`, ':', o.`productId`);

CREATE UNIQUE INDEX `offers_openKey_key` ON `offers`(`openKey`);
