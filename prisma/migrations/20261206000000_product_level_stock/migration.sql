-- Stock becomes one shared pool per product (Product.stock). Existing products start with the
-- sum of their variants' stock, so total sellable units do not change.
ALTER TABLE `products` ADD COLUMN `stock` INTEGER NOT NULL DEFAULT 0;

UPDATE `products` p
SET p.`stock` = COALESCE((SELECT SUM(v.`stock`) FROM `product_variants` v WHERE v.`productId` = p.`id`), 0);
