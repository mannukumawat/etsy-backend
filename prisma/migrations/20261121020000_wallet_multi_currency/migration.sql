-- Wallet multi-currency migration
-- Renames paise columns to generic "minor" (USD cents) and adds currency to WalletTopup.

-- WalletBalance: balancePaise → balanceMinor
ALTER TABLE `wallet_balances` CHANGE COLUMN `balancePaise` `balanceMinor` BIGINT NOT NULL DEFAULT 0;

-- WalletTransaction: amountPaise → amountMinor
ALTER TABLE `wallet_transactions` CHANGE COLUMN `amountPaise` `amountMinor` BIGINT NOT NULL DEFAULT 0;

-- WalletTopup: amountPaise → amountMinor + new currency column
ALTER TABLE `wallet_topups` CHANGE COLUMN `amountPaise` `amountMinor` BIGINT NOT NULL DEFAULT 0;
ALTER TABLE `wallet_topups` ADD COLUMN `currency` VARCHAR(10) NOT NULL DEFAULT 'USD' AFTER `amountMinor`;
