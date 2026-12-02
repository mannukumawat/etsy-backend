-- Variants can be hidden from the storefront without deleting them.
-- Existing variants stay visible (default true), so this changes nothing until an admin hides one.
ALTER TABLE `product_variants` ADD COLUMN `isVisible` BOOLEAN NOT NULL DEFAULT true;
