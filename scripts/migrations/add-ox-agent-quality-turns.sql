-- OxAgent 质量管控：回合轨迹 + 人工质检（不改动 user_activity_logs 使用记录）
CREATE TABLE IF NOT EXISTS ox_agent_quality_turns (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  session_id VARCHAR(64) NOT NULL COMMENT 'chat_sessions.id',
  user_message_id VARCHAR(64) NOT NULL,
  assistant_message_id VARCHAR(64) NOT NULL,
  ai_channel_code VARCHAR(64) NULL,
  question_preview VARCHAR(500) NOT NULL DEFAULT '',
  answer_preview VARCHAR(500) NOT NULL DEFAULT '',
  answer_mode VARCHAR(64) NULL,
  retrieval_query VARCHAR(1000) NULL,
  trace_json MEDIUMTEXT NULL COMMENT 'RagTrace JSON',
  qc_status VARCHAR(32) NOT NULL DEFAULT 'pending' COMMENT 'pending|reviewed',
  qc_score TINYINT NULL COMMENT '1-5',
  qc_labels JSON NULL COMMENT '标签数组',
  qc_note VARCHAR(1000) NULL,
  reviewed_by VARCHAR(64) NULL,
  reviewed_at TIMESTAMP NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uk_ox_qc_assistant_msg (assistant_message_id),
  INDEX idx_ox_qc_created (created_at),
  INDEX idx_ox_qc_status (qc_status, created_at),
  INDEX idx_ox_qc_session (session_id),
  INDEX idx_ox_qc_channel (ai_channel_code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  COMMENT='OxAgent 问答质量回合';
