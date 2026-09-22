-- 凭证 Asset + Profile；Skill App 绑定 default_credential_profile_id
CREATE TABLE IF NOT EXISTS ox_credential_assets (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  owner_user_id VARCHAR(36) NOT NULL,
  category VARCHAR(32) NOT NULL,
  name VARCHAR(128) NOT NULL,
  fields_json MEDIUMTEXT NOT NULL,
  is_enabled TINYINT(1) NOT NULL DEFAULT 1,
  remark VARCHAR(512) NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_owner_category (owner_user_id, category),
  INDEX idx_owner_enabled (owner_user_id, is_enabled)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS ox_credential_profiles (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  owner_user_id VARCHAR(36) NOT NULL,
  name VARCHAR(128) NOT NULL,
  merchant_asset_id BIGINT NULL,
  org_asset_id BIGINT NULL,
  developer_asset_id BIGINT NULL,
  is_default TINYINT(1) NOT NULL DEFAULT 0,
  is_enabled TINYINT(1) NOT NULL DEFAULT 1,
  remark VARCHAR(512) NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_owner (owner_user_id),
  INDEX idx_owner_default (owner_user_id, is_default)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS ox_credential_field_schemas (
  category VARCHAR(32) NOT NULL PRIMARY KEY,
  schema_json MEDIUMTEXT NOT NULL,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

ALTER TABLE ox_skill_apps
  ADD COLUMN default_credential_profile_id BIGINT NULL;

ALTER TABLE ox_credential_profiles
  ADD COLUMN org_asset_id BIGINT NULL;
