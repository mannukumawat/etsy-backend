ALTER TABLE `contact_messages`
    ADD COLUMN `reply` TEXT NULL,
    ADD COLUMN `repliedAt` DATETIME(3) NULL;
