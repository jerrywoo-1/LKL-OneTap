-- AI 开放平台「OneTap」会话（与开发者平台 chat_sessions / chat_messages 物理隔离）
-- USE `lkl-developer`;

CREATE TABLE IF NOT EXISTS ai_chat_sessions (
    id VARCHAR(36) PRIMARY KEY DEFAULT (UUID()),
    owner_type VARCHAR(16) NOT NULL DEFAULT 'visitor',
    owner_id VARCHAR(36) NOT NULL,
    title VARCHAR(200) NOT NULL DEFAULT '新对话',
    channel VARCHAR(50) NOT NULL DEFAULT 'labao',
    source_api_id VARCHAR(128) NULL COMMENT '预留：调试/来源绑定',
    ai_channel_code VARCHAR(64) NULL COMMENT '绑定的 AI Agent',
    external_session_id VARCHAR(128) NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    INDEX idx_ai_chat_owner (owner_type, owner_id),
    INDEX idx_ai_chat_owner_channel (owner_type, owner_id, channel),
    INDEX idx_ai_chat_updated (updated_at),
    INDEX idx_ai_chat_ai_channel (ai_channel_code)
);

CREATE TABLE IF NOT EXISTS ai_chat_messages (
    id VARCHAR(36) PRIMARY KEY DEFAULT (UUID()),
    session_id VARCHAR(36) NOT NULL,
    sort_order INT NOT NULL DEFAULT 0,
    role VARCHAR(16) NOT NULL,
    content MEDIUMTEXT NOT NULL,
    images JSON NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_ai_chat_msg_session (session_id),
    INDEX idx_ai_chat_msg_session_sort (session_id, sort_order),
    INDEX idx_ai_chat_msg_created (created_at),
    CONSTRAINT fk_ai_chat_messages_session
        FOREIGN KEY (session_id) REFERENCES ai_chat_sessions(id) ON DELETE CASCADE
);

SELECT 'ai_chat_sessions / ai_chat_messages 迁移完成' AS message;
