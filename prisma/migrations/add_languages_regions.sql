CREATE TABLE IF NOT EXISTS supported_languages (
  id VARCHAR(191) NOT NULL,
  code VARCHAR(20) NOT NULL,
  name VARCHAR(100) NOT NULL,
  enabled TINYINT(1) NOT NULL DEFAULT 1,
  position INT NOT NULL DEFAULT 0,
  createdAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updatedAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY supported_languages_code_key (code)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS supported_regions (
  id VARCHAR(191) NOT NULL,
  code VARCHAR(10) NOT NULL,
  name VARCHAR(100) NOT NULL,
  languageCode VARCHAR(20) NOT NULL,
  currency VARCHAR(10) NOT NULL,
  enabled TINYINT(1) NOT NULL DEFAULT 1,
  position INT NOT NULL DEFAULT 0,
  createdAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updatedAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY supported_regions_code_key (code)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci ENGINE=InnoDB;

-- Seed default languages
INSERT IGNORE INTO supported_languages (id, code, name, enabled, position, createdAt, updatedAt) VALUES
  ('lang_en_in', 'en-IN', 'English (IN)', 1, 0, NOW(3), NOW(3)),
  ('lang_en_us', 'en-US', 'English (US)', 1, 1, NOW(3), NOW(3)),
  ('lang_en_gb', 'en-GB', 'English (UK)', 1, 2, NOW(3), NOW(3)),
  ('lang_de',    'de',    'Deutsch',       1, 3, NOW(3), NOW(3)),
  ('lang_fr',    'fr',    'Français',      1, 4, NOW(3), NOW(3)),
  ('lang_es',    'es',    'Español',       1, 5, NOW(3), NOW(3)),
  ('lang_it',    'it',    'Italiano',      1, 6, NOW(3), NOW(3));

-- Seed default regions
INSERT IGNORE INTO supported_regions (id, code, name, languageCode, currency, enabled, position, createdAt, updatedAt) VALUES
  ('reg_IN', 'IN', 'India',          'en-IN', 'INR', 1, 0, NOW(3), NOW(3)),
  ('reg_US', 'US', 'United States',  'en-US', 'USD', 1, 1, NOW(3), NOW(3)),
  ('reg_GB', 'GB', 'United Kingdom', 'en-GB', 'GBP', 1, 2, NOW(3), NOW(3)),
  ('reg_DE', 'DE', 'Germany',        'de',    'EUR', 1, 3, NOW(3), NOW(3)),
  ('reg_FR', 'FR', 'France',         'fr',    'EUR', 1, 4, NOW(3), NOW(3)),
  ('reg_IT', 'IT', 'Italy',          'it',    'EUR', 1, 5, NOW(3), NOW(3)),
  ('reg_ES', 'ES', 'Spain',          'es',    'EUR', 1, 6, NOW(3), NOW(3));
