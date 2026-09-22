-- 对客 Skill 应用 / API Key / 确认令牌 / 调用日志
-- 运行时也会 ensureTable 自动建表；本文件供运维手工执行。

CREATE TABLE IF NOT EXISTS ox_skill_apps (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  owner_user_id VARCHAR(36) NOT NULL,
  name VARCHAR(128) NOT NULL,
  bound_debug_config_id INT NULL,
  status VARCHAR(16) NOT NULL DEFAULT 'active',
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_owner (owner_user_id),
  INDEX idx_status (status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS ox_skill_app_keys (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  app_id BIGINT NOT NULL,
  key_prefix VARCHAR(16) NOT NULL,
  key_hash CHAR(64) NOT NULL,
  name VARCHAR(64) NOT NULL DEFAULT 'default',
  last_used_at TIMESTAMP NULL,
  revoked_at TIMESTAMP NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uk_key_hash (key_hash),
  INDEX idx_app (app_id),
  INDEX idx_prefix (key_prefix)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS ox_skill_confirm_tokens (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  token_hash CHAR(64) NOT NULL,
  app_id BIGINT NOT NULL,
  skill_id VARCHAR(64) NOT NULL,
  tool_id VARCHAR(64) NOT NULL,
  api_id VARCHAR(64) NOT NULL,
  params_json MEDIUMTEXT NOT NULL,
  context_json MEDIUMTEXT NULL,
  request_id VARCHAR(64) NOT NULL,
  expires_at TIMESTAMP NOT NULL,
  used_at TIMESTAMP NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uk_token_hash (token_hash),
  INDEX idx_app_exp (app_id, expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS ox_skill_open_invocations (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  request_id VARCHAR(64) NOT NULL,
  app_id BIGINT NOT NULL,
  owner_user_id VARCHAR(36) NOT NULL,
  skill_id VARCHAR(64) NOT NULL,
  tool_id VARCHAR(64) NOT NULL,
  api_id VARCHAR(64) NOT NULL,
  status VARCHAR(32) NOT NULL,
  ok TINYINT(1) NOT NULL DEFAULT 0,
  code VARCHAR(32) NULL,
  message VARCHAR(512) NULL,
  dry_run TINYINT(1) NOT NULL DEFAULT 0,
  duration_ms INT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_request_id (request_id),
  INDEX idx_app_created (app_id, created_at),
  INDEX idx_owner_created (owner_user_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 若表已按旧版 INT 建好，执行下列迁移（可重复执行）
ALTER TABLE ox_skill_apps MODIFY COLUMN owner_user_id VARCHAR(36) NOT NULL;
ALTER TABLE ox_skill_open_invocations MODIFY COLUMN owner_user_id VARCHAR(36) NOT NULL;

CREATE TABLE IF NOT EXISTS ox_skill_app_entitlements (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  app_id BIGINT NOT NULL,
  skill_id VARCHAR(64) NOT NULL,
  status VARCHAR(16) NOT NULL DEFAULT 'active',
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uk_app_skill (app_id, skill_id),
  INDEX idx_app_status (app_id, status),
  INDEX idx_skill (skill_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS ox_skill_open_sessions (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  session_id VARCHAR(64) NOT NULL,
  app_id BIGINT NOT NULL,
  context_json MEDIUMTEXT NULL,
  last_skill_id VARCHAR(64) NULL,
  pending_confirm_token VARCHAR(128) NULL,
  pending_skill_id VARCHAR(64) NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uk_app_session (app_id, session_id),
  INDEX idx_updated (updated_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
