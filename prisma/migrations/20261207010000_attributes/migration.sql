-- Attributes: structured, filterable product attributes (Shape, Pattern, Room ...), seeded with a standard rug/home-decor list.
CREATE TABLE `attribute_defs` (
    `id` VARCHAR(191) NOT NULL,
    `key` VARCHAR(40) NOT NULL,
    `nameEn` VARCHAR(60) NOT NULL,
    `inputType` VARCHAR(8) NOT NULL DEFAULT 'single',
    `maxSelect` INTEGER NULL,
    `position` INTEGER NOT NULL DEFAULT 0,
    `isActive` BOOLEAN NOT NULL DEFAULT true,

    UNIQUE INDEX `attribute_defs_key_key`(`key`),
    INDEX `attribute_defs_isActive_position_idx`(`isActive`, `position`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `attribute_values` (
    `id` VARCHAR(191) NOT NULL,
    `attributeId` VARCHAR(191) NOT NULL,
    `labelEn` VARCHAR(60) NOT NULL,
    `position` INTEGER NOT NULL DEFAULT 0,

    INDEX `attribute_values_attributeId_position_idx`(`attributeId`, `position`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `category_attributes` (
    `categoryId` VARCHAR(191) NOT NULL,
    `attributeId` VARCHAR(191) NOT NULL,

    INDEX `category_attributes_attributeId_idx`(`attributeId`),
    PRIMARY KEY (`categoryId`, `attributeId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `product_attribute_values` (
    `productId` VARCHAR(191) NOT NULL,
    `attributeId` VARCHAR(191) NOT NULL,
    `valueId` VARCHAR(191) NOT NULL,

    INDEX `product_attribute_values_attributeId_valueId_idx`(`attributeId`, `valueId`),
    PRIMARY KEY (`productId`, `attributeId`, `valueId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `attribute_values` ADD CONSTRAINT `attribute_values_attributeId_fkey` FOREIGN KEY (`attributeId`) REFERENCES `attribute_defs`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `category_attributes` ADD CONSTRAINT `category_attributes_categoryId_fkey` FOREIGN KEY (`categoryId`) REFERENCES `categories`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `category_attributes` ADD CONSTRAINT `category_attributes_attributeId_fkey` FOREIGN KEY (`attributeId`) REFERENCES `attribute_defs`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `product_attribute_values` ADD CONSTRAINT `product_attribute_values_productId_fkey` FOREIGN KEY (`productId`) REFERENCES `products`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `product_attribute_values` ADD CONSTRAINT `product_attribute_values_attributeId_fkey` FOREIGN KEY (`attributeId`) REFERENCES `attribute_defs`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `product_attribute_values` ADD CONSTRAINT `product_attribute_values_valueId_fkey` FOREIGN KEY (`valueId`) REFERENCES `attribute_values`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- Seed (no category rows = applies to every category).
INSERT INTO `attribute_defs` (`id`,`key`,`nameEn`,`inputType`,`maxSelect`,`position`,`isActive`) VALUES ('attr-shape','shape','Shape','single',NULL,0,true);
INSERT INTO `attribute_values` (`id`,`attributeId`,`labelEn`,`position`) VALUES ('attr-shape__circle','attr-shape','Circle',0);
INSERT INTO `attribute_values` (`id`,`attributeId`,`labelEn`,`position`) VALUES ('attr-shape__hexagon','attr-shape','Hexagon',1);
INSERT INTO `attribute_values` (`id`,`attributeId`,`labelEn`,`position`) VALUES ('attr-shape__irregular','attr-shape','Irregular',2);
INSERT INTO `attribute_values` (`id`,`attributeId`,`labelEn`,`position`) VALUES ('attr-shape__octagon','attr-shape','Octagon',3);
INSERT INTO `attribute_values` (`id`,`attributeId`,`labelEn`,`position`) VALUES ('attr-shape__oval','attr-shape','Oval',4);
INSERT INTO `attribute_values` (`id`,`attributeId`,`labelEn`,`position`) VALUES ('attr-shape__rectangle','attr-shape','Rectangle',5);
INSERT INTO `attribute_values` (`id`,`attributeId`,`labelEn`,`position`) VALUES ('attr-shape__semicircle','attr-shape','Semicircle',6);
INSERT INTO `attribute_values` (`id`,`attributeId`,`labelEn`,`position`) VALUES ('attr-shape__square','attr-shape','Square',7);
INSERT INTO `attribute_values` (`id`,`attributeId`,`labelEn`,`position`) VALUES ('attr-shape__triangle','attr-shape','Triangle',8);
INSERT INTO `attribute_defs` (`id`,`key`,`nameEn`,`inputType`,`maxSelect`,`position`,`isActive`) VALUES ('attr-pattern','pattern','Pattern','multi',3,1,true);
INSERT INTO `attribute_values` (`id`,`attributeId`,`labelEn`,`position`) VALUES ('attr-pattern__abstract','attr-pattern','Abstract',0);
INSERT INTO `attribute_values` (`id`,`attributeId`,`labelEn`,`position`) VALUES ('attr-pattern__animal-print','attr-pattern','Animal print',1);
INSERT INTO `attribute_values` (`id`,`attributeId`,`labelEn`,`position`) VALUES ('attr-pattern__border','attr-pattern','Border',2);
INSERT INTO `attribute_values` (`id`,`attributeId`,`labelEn`,`position`) VALUES ('attr-pattern__chevron','attr-pattern','Chevron',3);
INSERT INTO `attribute_values` (`id`,`attributeId`,`labelEn`,`position`) VALUES ('attr-pattern__floral','attr-pattern','Floral',4);
INSERT INTO `attribute_values` (`id`,`attributeId`,`labelEn`,`position`) VALUES ('attr-pattern__geometric','attr-pattern','Geometric',5);
INSERT INTO `attribute_values` (`id`,`attributeId`,`labelEn`,`position`) VALUES ('attr-pattern__kilim','attr-pattern','Kilim',6);
INSERT INTO `attribute_values` (`id`,`attributeId`,`labelEn`,`position`) VALUES ('attr-pattern__moroccan','attr-pattern','Moroccan',7);
INSERT INTO `attribute_values` (`id`,`attributeId`,`labelEn`,`position`) VALUES ('attr-pattern__oriental','attr-pattern','Oriental',8);
INSERT INTO `attribute_values` (`id`,`attributeId`,`labelEn`,`position`) VALUES ('attr-pattern__plain-solid','attr-pattern','Plain/solid',9);
INSERT INTO `attribute_values` (`id`,`attributeId`,`labelEn`,`position`) VALUES ('attr-pattern__stripe','attr-pattern','Stripe',10);
INSERT INTO `attribute_values` (`id`,`attributeId`,`labelEn`,`position`) VALUES ('attr-pattern__tribal','attr-pattern','Tribal',11);
INSERT INTO `attribute_values` (`id`,`attributeId`,`labelEn`,`position`) VALUES ('attr-pattern__trellis','attr-pattern','Trellis',12);
INSERT INTO `attribute_values` (`id`,`attributeId`,`labelEn`,`position`) VALUES ('attr-pattern__vintage','attr-pattern','Vintage',13);
INSERT INTO `attribute_defs` (`id`,`key`,`nameEn`,`inputType`,`maxSelect`,`position`,`isActive`) VALUES ('attr-indoor-outdoor','indoor-outdoor','Indoor/Outdoor','multi',2,2,true);
INSERT INTO `attribute_values` (`id`,`attributeId`,`labelEn`,`position`) VALUES ('attr-indoor-outdoor__indoor','attr-indoor-outdoor','Indoor',0);
INSERT INTO `attribute_values` (`id`,`attributeId`,`labelEn`,`position`) VALUES ('attr-indoor-outdoor__outdoor','attr-indoor-outdoor','Outdoor',1);
INSERT INTO `attribute_defs` (`id`,`key`,`nameEn`,`inputType`,`maxSelect`,`position`,`isActive`) VALUES ('attr-material-features','material-features','Material features','multi',5,3,true);
INSERT INTO `attribute_values` (`id`,`attributeId`,`labelEn`,`position`) VALUES ('attr-material-features__handmade','attr-material-features','Handmade',0);
INSERT INTO `attribute_values` (`id`,`attributeId`,`labelEn`,`position`) VALUES ('attr-material-features__handwoven','attr-material-features','Handwoven',1);
INSERT INTO `attribute_values` (`id`,`attributeId`,`labelEn`,`position`) VALUES ('attr-material-features__hand-knotted','attr-material-features','Hand-knotted',2);
INSERT INTO `attribute_values` (`id`,`attributeId`,`labelEn`,`position`) VALUES ('attr-material-features__natural-fibre','attr-material-features','Natural fibre',3);
INSERT INTO `attribute_values` (`id`,`attributeId`,`labelEn`,`position`) VALUES ('attr-material-features__organic','attr-material-features','Organic',4);
INSERT INTO `attribute_values` (`id`,`attributeId`,`labelEn`,`position`) VALUES ('attr-material-features__recycled','attr-material-features','Recycled',5);
INSERT INTO `attribute_values` (`id`,`attributeId`,`labelEn`,`position`) VALUES ('attr-material-features__vegan','attr-material-features','Vegan',6);
INSERT INTO `attribute_values` (`id`,`attributeId`,`labelEn`,`position`) VALUES ('attr-material-features__washable','attr-material-features','Washable',7);
INSERT INTO `attribute_values` (`id`,`attributeId`,`labelEn`,`position`) VALUES ('attr-material-features__non-toxic','attr-material-features','Non-toxic',8);
INSERT INTO `attribute_values` (`id`,`attributeId`,`labelEn`,`position`) VALUES ('attr-material-features__fair-trade','attr-material-features','Fair trade',9);
INSERT INTO `attribute_defs` (`id`,`key`,`nameEn`,`inputType`,`maxSelect`,`position`,`isActive`) VALUES ('attr-home-style','home-style','Home style','single',NULL,4,true);
INSERT INTO `attribute_values` (`id`,`attributeId`,`labelEn`,`position`) VALUES ('attr-home-style__bohemian','attr-home-style','Bohemian',0);
INSERT INTO `attribute_values` (`id`,`attributeId`,`labelEn`,`position`) VALUES ('attr-home-style__coastal','attr-home-style','Coastal',1);
INSERT INTO `attribute_values` (`id`,`attributeId`,`labelEn`,`position`) VALUES ('attr-home-style__contemporary','attr-home-style','Contemporary',2);
INSERT INTO `attribute_values` (`id`,`attributeId`,`labelEn`,`position`) VALUES ('attr-home-style__farmhouse','attr-home-style','Farmhouse',3);
INSERT INTO `attribute_values` (`id`,`attributeId`,`labelEn`,`position`) VALUES ('attr-home-style__industrial','attr-home-style','Industrial',4);
INSERT INTO `attribute_values` (`id`,`attributeId`,`labelEn`,`position`) VALUES ('attr-home-style__mid-century-modern','attr-home-style','Mid-century modern',5);
INSERT INTO `attribute_values` (`id`,`attributeId`,`labelEn`,`position`) VALUES ('attr-home-style__minimalist','attr-home-style','Minimalist',6);
INSERT INTO `attribute_values` (`id`,`attributeId`,`labelEn`,`position`) VALUES ('attr-home-style__rustic','attr-home-style','Rustic',7);
INSERT INTO `attribute_values` (`id`,`attributeId`,`labelEn`,`position`) VALUES ('attr-home-style__scandinavian','attr-home-style','Scandinavian',8);
INSERT INTO `attribute_values` (`id`,`attributeId`,`labelEn`,`position`) VALUES ('attr-home-style__traditional','attr-home-style','Traditional',9);
INSERT INTO `attribute_defs` (`id`,`key`,`nameEn`,`inputType`,`maxSelect`,`position`,`isActive`) VALUES ('attr-occasion','occasion','Occasion','single',NULL,5,true);
INSERT INTO `attribute_values` (`id`,`attributeId`,`labelEn`,`position`) VALUES ('attr-occasion__1st-birthday','attr-occasion','1st birthday',0);
INSERT INTO `attribute_values` (`id`,`attributeId`,`labelEn`,`position`) VALUES ('attr-occasion__anniversary','attr-occasion','Anniversary',1);
INSERT INTO `attribute_values` (`id`,`attributeId`,`labelEn`,`position`) VALUES ('attr-occasion__baby-shower','attr-occasion','Baby shower',2);
INSERT INTO `attribute_values` (`id`,`attributeId`,`labelEn`,`position`) VALUES ('attr-occasion__bachelor-party','attr-occasion','Bachelor party',3);
INSERT INTO `attribute_values` (`id`,`attributeId`,`labelEn`,`position`) VALUES ('attr-occasion__bachelorette-party','attr-occasion','Bachelorette party',4);
INSERT INTO `attribute_values` (`id`,`attributeId`,`labelEn`,`position`) VALUES ('attr-occasion__back-to-school','attr-occasion','Back to school',5);
INSERT INTO `attribute_values` (`id`,`attributeId`,`labelEn`,`position`) VALUES ('attr-occasion__baptism','attr-occasion','Baptism',6);
INSERT INTO `attribute_values` (`id`,`attributeId`,`labelEn`,`position`) VALUES ('attr-occasion__bar-bat-mitzvah','attr-occasion','Bar & bat mitzvah',7);
INSERT INTO `attribute_values` (`id`,`attributeId`,`labelEn`,`position`) VALUES ('attr-occasion__birthday','attr-occasion','Birthday',8);
INSERT INTO `attribute_values` (`id`,`attributeId`,`labelEn`,`position`) VALUES ('attr-occasion__bridal-shower','attr-occasion','Bridal shower',9);
INSERT INTO `attribute_values` (`id`,`attributeId`,`labelEn`,`position`) VALUES ('attr-occasion__confirmation','attr-occasion','Confirmation',10);
INSERT INTO `attribute_values` (`id`,`attributeId`,`labelEn`,`position`) VALUES ('attr-occasion__engagement','attr-occasion','Engagement',11);
INSERT INTO `attribute_values` (`id`,`attributeId`,`labelEn`,`position`) VALUES ('attr-occasion__first-communion','attr-occasion','First communion',12);
INSERT INTO `attribute_values` (`id`,`attributeId`,`labelEn`,`position`) VALUES ('attr-occasion__graduation','attr-occasion','Graduation',13);
INSERT INTO `attribute_values` (`id`,`attributeId`,`labelEn`,`position`) VALUES ('attr-occasion__housewarming','attr-occasion','Housewarming',14);
INSERT INTO `attribute_values` (`id`,`attributeId`,`labelEn`,`position`) VALUES ('attr-occasion__moving','attr-occasion','Moving',15);
INSERT INTO `attribute_values` (`id`,`attributeId`,`labelEn`,`position`) VALUES ('attr-occasion__retirement','attr-occasion','Retirement',16);
INSERT INTO `attribute_values` (`id`,`attributeId`,`labelEn`,`position`) VALUES ('attr-occasion__wedding','attr-occasion','Wedding',17);
INSERT INTO `attribute_defs` (`id`,`key`,`nameEn`,`inputType`,`maxSelect`,`position`,`isActive`) VALUES ('attr-celebration','celebration','Celebration','single',NULL,6,true);
INSERT INTO `attribute_values` (`id`,`attributeId`,`labelEn`,`position`) VALUES ('attr-celebration__christmas','attr-celebration','Christmas',0);
INSERT INTO `attribute_values` (`id`,`attributeId`,`labelEn`,`position`) VALUES ('attr-celebration__cinco-de-mayo','attr-celebration','Cinco de Mayo',1);
INSERT INTO `attribute_values` (`id`,`attributeId`,`labelEn`,`position`) VALUES ('attr-celebration__dia-de-los-muertos','attr-celebration','Dia de los Muertos',2);
INSERT INTO `attribute_values` (`id`,`attributeId`,`labelEn`,`position`) VALUES ('attr-celebration__diwali','attr-celebration','Diwali',3);
INSERT INTO `attribute_values` (`id`,`attributeId`,`labelEn`,`position`) VALUES ('attr-celebration__easter','attr-celebration','Easter',4);
INSERT INTO `attribute_values` (`id`,`attributeId`,`labelEn`,`position`) VALUES ('attr-celebration__eid','attr-celebration','Eid',5);
INSERT INTO `attribute_values` (`id`,`attributeId`,`labelEn`,`position`) VALUES ('attr-celebration__father-s-day','attr-celebration','Father''s Day',6);
INSERT INTO `attribute_values` (`id`,`attributeId`,`labelEn`,`position`) VALUES ('attr-celebration__halloween','attr-celebration','Halloween',7);
INSERT INTO `attribute_values` (`id`,`attributeId`,`labelEn`,`position`) VALUES ('attr-celebration__hanukkah','attr-celebration','Hanukkah',8);
INSERT INTO `attribute_values` (`id`,`attributeId`,`labelEn`,`position`) VALUES ('attr-celebration__independence-day','attr-celebration','Independence Day',9);
INSERT INTO `attribute_values` (`id`,`attributeId`,`labelEn`,`position`) VALUES ('attr-celebration__kwanzaa','attr-celebration','Kwanzaa',10);
INSERT INTO `attribute_values` (`id`,`attributeId`,`labelEn`,`position`) VALUES ('attr-celebration__mother-s-day','attr-celebration','Mother''s Day',11);
INSERT INTO `attribute_values` (`id`,`attributeId`,`labelEn`,`position`) VALUES ('attr-celebration__new-year','attr-celebration','New Year',12);
INSERT INTO `attribute_values` (`id`,`attributeId`,`labelEn`,`position`) VALUES ('attr-celebration__st-patrick-s-day','attr-celebration','St Patrick''s Day',13);
INSERT INTO `attribute_values` (`id`,`attributeId`,`labelEn`,`position`) VALUES ('attr-celebration__thanksgiving','attr-celebration','Thanksgiving',14);
INSERT INTO `attribute_values` (`id`,`attributeId`,`labelEn`,`position`) VALUES ('attr-celebration__valentine-s-day','attr-celebration','Valentine''s Day',15);
INSERT INTO `attribute_defs` (`id`,`key`,`nameEn`,`inputType`,`maxSelect`,`position`,`isActive`) VALUES ('attr-room','room','Room','multi',5,7,true);
INSERT INTO `attribute_values` (`id`,`attributeId`,`labelEn`,`position`) VALUES ('attr-room__bathroom','attr-room','Bathroom',0);
INSERT INTO `attribute_values` (`id`,`attributeId`,`labelEn`,`position`) VALUES ('attr-room__bedroom','attr-room','Bedroom',1);
INSERT INTO `attribute_values` (`id`,`attributeId`,`labelEn`,`position`) VALUES ('attr-room__dorm','attr-room','Dorm',2);
INSERT INTO `attribute_values` (`id`,`attributeId`,`labelEn`,`position`) VALUES ('attr-room__entryway','attr-room','Entryway',3);
INSERT INTO `attribute_values` (`id`,`attributeId`,`labelEn`,`position`) VALUES ('attr-room__hallway','attr-room','Hallway',4);
INSERT INTO `attribute_values` (`id`,`attributeId`,`labelEn`,`position`) VALUES ('attr-room__kids','attr-room','Kids',5);
INSERT INTO `attribute_values` (`id`,`attributeId`,`labelEn`,`position`) VALUES ('attr-room__kitchen-dining','attr-room','Kitchen & dining',6);
INSERT INTO `attribute_values` (`id`,`attributeId`,`labelEn`,`position`) VALUES ('attr-room__laundry','attr-room','Laundry',7);
INSERT INTO `attribute_values` (`id`,`attributeId`,`labelEn`,`position`) VALUES ('attr-room__living-room','attr-room','Living room',8);
INSERT INTO `attribute_values` (`id`,`attributeId`,`labelEn`,`position`) VALUES ('attr-room__nursery','attr-room','Nursery',9);
INSERT INTO `attribute_values` (`id`,`attributeId`,`labelEn`,`position`) VALUES ('attr-room__office','attr-room','Office',10);
INSERT INTO `attribute_values` (`id`,`attributeId`,`labelEn`,`position`) VALUES ('attr-room__outdoor-space','attr-room','Outdoor space',11);
