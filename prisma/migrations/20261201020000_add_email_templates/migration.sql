CREATE TABLE `email_templates` (
    `key` VARCHAR(80) NOT NULL,
    `label` VARCHAR(120) NOT NULL,
    `subject` VARCHAR(200) NOT NULL,
    `body` TEXT NOT NULL,
    `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
    PRIMARY KEY (`key`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

INSERT INTO `email_templates` (`key`, `label`, `subject`, `body`) VALUES
('registration_otp', 'Registration OTP', 'Verify your email', 'Hello,\n\nUse this verification code to create your Dignity Art Edge account:\n\n{{code}}\n\nThis code expires in {{expiresMinutes}} minutes. If you did not request it, you can safely ignore this email.'),
('password_reset_otp', 'Password reset OTP', 'Reset your password', 'Hello {{name}},\n\nUse this verification code to reset your password:\n\n{{code}}\n\nThis code expires in {{expiresMinutes}} minutes. If you did not request it, you can safely ignore this email.'),
('contact_reply', 'Customer message reply', 'Re: {{subject}} [{{reference}}]', 'Hello {{name}},\n\n{{reply}}\n\n--- Your original message ---\n{{originalMessage}}');
