-- 平台 Agent 运行记录：一次任务一行，步骤快照用于回放和交付统计。
-- 应用启动时 agent-run-store 也会 CREATE TABLE IF NOT EXISTS。

CREATE TABLE IF NOT EXISTS ox_agent_runs (
  id VARCHAR(64) PRIMARY KEY,
  skill_id VARCHAR(64) NOT NULL,
  goal VARCHAR(255) NOT NULL,
  status VARCHAR(32) NOT NULL,
  runtime VARCHAR(16) NOT NULL,
  cursor_index INT NOT NULL DEFAULT 0,
  steps_json JSON NOT NULL,
  outcome_kind VARCHAR(32) NULL,
  delivery_status VARCHAR(16) NOT NULL,
  poll_spent_ms INT NOT NULL DEFAULT 0,
  auto_resume_count INT NOT NULL DEFAULT 0,
  last_note VARCHAR(512) NULL,
  artifact_url VARCHAR(512) NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_skill_updated (skill_id, updated_at),
  INDEX idx_delivery (skill_id, delivery_status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
