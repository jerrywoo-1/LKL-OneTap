-- Skill 发起请求调用摘要（管理端「近期调用」）
CREATE TABLE IF NOT EXISTS ox_skill_invocations (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  skill_id VARCHAR(64) NOT NULL,
  tool_name VARCHAR(64) NOT NULL,
  api_id VARCHAR(64) NOT NULL,
  ok TINYINT(1) NOT NULL DEFAULT 0,
  code VARCHAR(32) NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_skill_created (skill_id, created_at),
  INDEX idx_created (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
